import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../lib/api', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: { GET: get },
}));

import { AutocompleteInput, TagInput } from '../components/autocomplete-input';
import { Field } from '../components/ui/field';
import { renderApp } from './render';

const reply = (data: string[]) => ({ data, response: { ok: true } });
const names = Array.from({ length: 10 }, (_, i) => `Shop ${i}`);

function NameField() {
  const [v, setV] = useState('');
  return (
    <>
      <label htmlFor="n">Name</label>
      <AutocompleteInput id="n" kind="name" value={v} onChange={setV} />
    </>
  );
}

function Tags() {
  const [v, setV] = useState<string[]>([]);
  return (
    <>
      <label htmlFor="t">Tags</label>
      <TagInput id="t" value={v} onChange={setV} />
    </>
  );
}

beforeEach(() => {
  get.mockReset().mockImplementation(async () => reply(names));
});

describe('AutocompleteInput', () => {
  it('opens on focus with the top suggestions', async () => {
    const user = userEvent.setup();
    renderApp(<NameField />);
    await user.click(screen.getByLabelText('Name'));
    expect(await screen.findAllByRole('option')).toHaveLength(10);
    expect(screen.getByRole('listbox', { name: 'Suggestions' })).toBeInTheDocument();
  });

  it('keeps the suggestion list out of the tab order', async () => {
    const user = userEvent.setup();
    renderApp(<NameField />);
    await user.click(screen.getByLabelText('Name'));
    await screen.findAllByRole('option');
    expect(screen.getByRole('listbox')).toHaveAttribute('tabindex', '-1');
  });

  it('keeps the old list while the next request is pending', async () => {
    const user = userEvent.setup();
    renderApp(<NameField />);
    await user.click(screen.getByLabelText('Name'));
    await screen.findAllByRole('option');
    get.mockImplementation(() => new Promise(() => undefined));
    await user.type(screen.getByLabelText('Name'), 'S');
    expect(get).toHaveBeenLastCalledWith(
      '/api/v1/suggestions',
      expect.objectContaining({ params: { query: { kind: 'name', q: 'S' } } }),
    );
    expect(screen.getAllByRole('option')).toHaveLength(10);
  });

  it('keeps the list when a request fails', async () => {
    const user = userEvent.setup();
    renderApp(<NameField />);
    await user.click(screen.getByLabelText('Name'));
    await screen.findAllByRole('option');
    get.mockImplementation(async () => ({ error: {}, response: { ok: false, status: 500 } }));
    await user.type(screen.getByLabelText('Name'), 'x');
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(screen.getAllByRole('option')).toHaveLength(10);
  });

  it('closes on blur and on Escape', async () => {
    const user = userEvent.setup();
    renderApp(<NameField />);
    await user.click(screen.getByLabelText('Name'));
    await screen.findAllByRole('option');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Name'), 'S');
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    await user.tab();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('fills the field when a name is picked and closes', async () => {
    const user = userEvent.setup();
    renderApp(<NameField />);
    await user.click(screen.getByLabelText('Name'));
    await user.click(await screen.findByRole('option', { name: 'Shop 3' }));
    expect(screen.getByLabelText('Name')).toHaveValue('Shop 3');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('picks with the arrow keys and Enter', async () => {
    const user = userEvent.setup();
    renderApp(<NameField />);
    await user.click(screen.getByLabelText('Name'));
    await screen.findAllByRole('option');
    await user.keyboard('{ArrowUp}{Enter}');
    expect(screen.getByLabelText('Name')).toHaveValue('Shop 0');
  });

  describe('keyboard dismissal', () => {
    const listeners = new Set<() => void>();
    const vv = {
      height: 800,
      offsetTop: 0,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    };
    const resize = (height: number) =>
      act(() => {
        vv.height = height;
        listeners.forEach((fn) => fn());
      });

    beforeEach(() => {
      vv.height = 800;
      vi.stubGlobal('visualViewport', vv);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('closes when the viewport grows back', async () => {
      const user = userEvent.setup();
      renderApp(<NameField />);
      await user.click(screen.getByLabelText('Name'));
      await screen.findAllByRole('option');
      resize(450);
      expect(screen.getByRole('listbox')).toBeInTheDocument();
      resize(800);
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('stays open when the keyboard never opened', async () => {
      const user = userEvent.setup();
      renderApp(<NameField />);
      await user.click(screen.getByLabelText('Name'));
      await screen.findAllByRole('option');
      resize(790);
      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });
  });
});

describe('TagInput', () => {
  it('adds a chip when a suggestion is picked and excludes it afterwards', async () => {
    get.mockImplementation(async () => reply(['alpha', 'beta']));
    const user = userEvent.setup();
    renderApp(<Tags />);
    await user.click(screen.getByLabelText('Tags'));
    await user.click(await screen.findByRole('option', { name: 'alpha' }));
    expect(screen.getByRole('button', { name: /alpha/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Tags')).toHaveValue('');
    expect(screen.getByLabelText('Tags')).toHaveFocus();
    await waitFor(() =>
      expect(get).toHaveBeenLastCalledWith(
        '/api/v1/suggestions',
        expect.objectContaining({
          params: { query: { kind: 'tag', q: '', exclude: 'alpha' } },
        }),
      ),
    );
  });

  it('adds a tapped suggestion inside a label next to existing chips', async () => {
    get.mockImplementation(async () => reply(['beta']));
    const user = userEvent.setup();
    function Wrapped() {
      const [v, setV] = useState<string[]>(['alpha']);
      return (
        <Field label="Wrapped tags">
          <TagInput value={v} onChange={setV} />
        </Field>
      );
    }
    renderApp(<Wrapped />);
    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'beta' }));
    expect(screen.getByRole('button', { name: 'Remove tag alpha' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove tag beta' })).toBeInTheDocument();
  });

  it('does not add the typed text when a suggestion is tapped', async () => {
    get.mockImplementation(async () => reply(['alpha']));
    const user = userEvent.setup();
    renderApp(<Tags />);
    await user.type(screen.getByLabelText('Tags'), 'al');
    await user.click(await screen.findByRole('option', { name: 'alpha' }));
    expect(screen.queryByRole('button', { name: /^Remove tag al$/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });
});
