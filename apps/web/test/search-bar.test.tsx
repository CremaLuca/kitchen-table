import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SearchBar } from '../components/search-bar';
import { renderApp } from './render';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(),
}));

describe('SearchBar', () => {
  it('lists underscore keywords on focus and inserts one on click', async () => {
    renderApp(<SearchBar />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Search' }));
    expect(screen.getByRole('option', { name: '_owner:' })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: '_note:' }));
    expect(screen.getByRole('combobox')).toHaveValue('_note:');
  });

  it('picks a keyword with the arrow keys and Enter, closes with Escape', async () => {
    renderApp(<SearchBar />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox'));
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(screen.getByRole('combobox')).toHaveValue('_note:');
    expect(push).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
