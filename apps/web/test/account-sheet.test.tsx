import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { put, get, del } = vi.hoisted(() => ({ put: vi.fn(), get: vi.fn(), del: vi.fn() }));
vi.mock('../lib/api', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: { PUT: put, GET: get, DELETE: del },
}));

import { AccountSheet } from '../components/account-sheet';
import { keys } from '../lib/queries';
import { account, accounts, renderApp } from './render';

beforeEach(() => {
  put.mockReset();
  put.mockResolvedValue({ data: {}, response: { ok: true } });
  get.mockReset().mockImplementation(async (path: string) => {
    if (!path.endsWith('/usage')) throw new Error('not mocked');
    return { data: { transactionCount: 0 }, response: { ok: true } };
  });
  del.mockReset().mockResolvedValue({ data: undefined, response: { ok: true } });
});

describe('account delete message', () => {
  const existing = () => (
    <AccountSheet open onOpenChange={() => undefined} account={accounts[0]!} />
  );

  it('says in green when the account has no transactions', async () => {
    const user = userEvent.setup();
    renderApp(existing());
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const note = await screen.findByText('This account has no transactions.');
    expect(note).toHaveClass('text-green-700');
    expect(screen.queryByText(/also deletes all of its transactions/)).not.toBeInTheDocument();
  });

  it('warns that transactions go with the account', async () => {
    get.mockImplementation(async (path: string) => {
      if (!path.endsWith('/usage')) throw new Error('not mocked');
      return { data: { transactionCount: 2 }, response: { ok: true } };
    });
    const user = userEvent.setup();
    renderApp(existing());
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/also deletes all of its transactions/)).toBeInTheDocument();
    expect(screen.queryByText('This account has no transactions.')).not.toBeInTheDocument();
  });
});

const optionLabels = () =>
  within(screen.getByLabelText('Type'))
    .getAllByRole('option')
    .map((o) => o.textContent);

describe('account type select', () => {
  it('lists the built-in types and Other', () => {
    renderApp(<AccountSheet open onOpenChange={() => undefined} account={null} />);
    expect(optionLabels()).toEqual([
      'Cash',
      'Checking account',
      'Savings',
      'Investments',
      'Benefits',
      'Lending',
      'Other…',
    ]);
  });

  it('saves a built-in type as its key', async () => {
    const user = userEvent.setup();
    renderApp(<AccountSheet open onOpenChange={() => undefined} account={null} />);
    await user.type(screen.getByLabelText('Name'), 'Jar');
    await user.selectOptions(screen.getByLabelText('Type'), 'Savings');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(put.mock.calls[0]![1].body).toMatchObject({ name: 'Jar', type: 'savings' });
  });

  it('reveals a text input for Other and sends the custom type', async () => {
    const user = userEvent.setup();
    renderApp(<AccountSheet open onOpenChange={() => undefined} account={null} />);
    expect(screen.queryByLabelText('New type')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Name'), 'Coins');
    await user.selectOptions(screen.getByLabelText('Type'), 'Other…');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(screen.getByLabelText('New type'), 'Crypto');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(put.mock.calls[0]![1].body).toMatchObject({ name: 'Coins', type: 'Crypto' });
  });

  it('offers custom types already in use on the next open', () => {
    renderApp(<AccountSheet open onOpenChange={() => undefined} account={null} />, (client) =>
      client.setQueryData(keys.accounts, [
        ...accounts,
        { ...account('a3', 'Wallet 2'), type: 'Crypto' },
      ]),
    );
    expect(optionLabels()).toContain('Crypto');
  });

  it('keeps the existing custom type selected when editing', () => {
    const crypto = { ...account('a3', 'Wallet 2'), type: 'Crypto' };
    renderApp(<AccountSheet open onOpenChange={() => undefined} account={crypto} />, (client) =>
      client.setQueryData(keys.accounts, [...accounts, crypto]),
    );
    expect(screen.getByLabelText('Type')).toHaveValue('Crypto');
  });
});
