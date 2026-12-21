import { screen } from '@testing-library/react';
import type { QueryClient } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TransactionForm } from '../components/transaction-form';
import { keys } from '../lib/queries';
import type { Transaction } from '../lib/types';
import { account, accounts, renderApp } from './render';

const show = () => renderApp(<TransactionForm onDone={() => undefined} />);

const stored: Transaction = {
  id: '00000000-0000-4000-8000-0000000000cc',
  type: 'expense',
  occurredAt: '2026-10-20T08:00:00.000Z',
  currency: 'EUR',
  amount: '1500',
  name: 'Gym',
  notes: null,
  tags: [],
  accountId: accounts[0]!.id,
  destinationAccountId: null,
  fee: null,
  destinationCurrency: null,
  destinationAmount: null,
  rate: null,
  categoryId: null,
  repetitionId: null,
  occurrenceDate: null,
  detached: false,
  repeat: null,
  createdBy: null,
  createdAt: '2026-10-01T14:30:00.000Z',
  updatedAt: '2026-10-01T14:30:00.000Z',
};

const asUser = (id: string) => (client: QueryClient) =>
  client.setQueryData(keys.me, { id } as never);

describe('TransactionForm layout', () => {
  it('puts the date right after the type tabs, before the account', () => {
    show();
    const follows = (a: HTMLElement, b: HTMLElement) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const date = screen.getByLabelText('Date and time');
    expect(follows(screen.getByRole('tablist'), date)).toBe(true);
    expect(follows(date, screen.getByLabelText('Account'))).toBe(true);
  });

  it('focuses the account on open and keeps the skipped fields out of the tab order', () => {
    show();
    expect(screen.getByLabelText('Account')).toHaveFocus();
    expect(screen.getByLabelText('Date and time')).toHaveAttribute('tabindex', '-1');
    expect(screen.getByLabelText('Currency')).toHaveAttribute('tabindex', '-1');
    expect(screen.getByLabelText('Tags')).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('button', { name: /^Repeat/ })).toHaveAttribute('tabindex', '-1');
  });

  it('tabs from the account to the amount', async () => {
    const user = userEvent.setup();
    show();
    await user.tab();
    expect(screen.getByLabelText('Amount')).toHaveFocus();
    await user.tab();
    expect(screen.getByLabelText('Category')).toHaveFocus();
    await user.tab();
    expect(screen.getByLabelText('Name')).toHaveFocus();
    await user.tab();
    expect(screen.getByLabelText('Notes')).toHaveFocus();
  });
});

describe('TransactionForm transfer fee', () => {
  const fee = () => screen.getByRole('button', { name: /^Fee/ });

  it('starts collapsed for a new transfer and expands on demand', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('tab', { name: 'Transfer' }));
    expect(fee()).toHaveAttribute('aria-expanded', 'false');
    await user.click(fee());
    expect(fee()).toHaveAttribute('aria-expanded', 'true');
  });

  it('starts open when editing a transfer with a fee, and shows the fee when collapsed', async () => {
    const user = userEvent.setup();
    renderApp(
      <TransactionForm
        onDone={() => undefined}
        transaction={{
          ...stored,
          type: 'transfer',
          destinationAccountId: accounts[1]!.id,
          fee: '150',
        }}
      />,
    );
    expect(fee()).toHaveAttribute('aria-expanded', 'true');
    await user.click(fee());
    expect(fee()).toHaveTextContent('1.50 EUR');
    expect(screen.getByLabelText('Fee')).toHaveValue('1.50');
  });

  it('starts collapsed when editing a transfer without a fee', () => {
    renderApp(
      <TransactionForm
        onDone={() => undefined}
        transaction={{
          ...stored,
          type: 'transfer',
          destinationAccountId: accounts[1]!.id,
          fee: '0',
        }}
      />,
    );
    expect(fee()).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('TransactionForm creation info', () => {
  it('is hidden for a new transaction', () => {
    show();
    expect(screen.queryByText(/^Created/)).not.toBeInTheDocument();
  });

  it('shows only the date for a transaction the user created', () => {
    renderApp(
      <TransactionForm
        onDone={() => undefined}
        transaction={{ ...stored, createdBy: { id: 'u1', username: 'luca' } }}
      />,
      asUser('u1'),
    );
    const line = screen.getByText(/^Created/);
    expect(line).toHaveTextContent('Oct 1, 2026');
    expect(line).not.toHaveTextContent('by');
  });

  it('names another user as the creator', () => {
    renderApp(
      <TransactionForm
        onDone={() => undefined}
        transaction={{ ...stored, createdBy: { id: 'u2', username: 'anna' } }}
      />,
      asUser('u1'),
    );
    expect(screen.getByText(/^Created/)).toHaveTextContent('by anna');
  });

  it('names the creator on a group account even when it is the current user', () => {
    renderApp(
      <TransactionForm
        onDone={() => undefined}
        transaction={{ ...stored, createdBy: { id: 'u1', username: 'luca' } }}
      />,
      (client) => {
        asUser('u1')(client);
        client.setQueryData(keys.accounts, [
          { ...accounts[0]!, ownerType: 'group', ownerId: 'g1' },
        ]);
      },
    );
    expect(screen.getByText(/^Created/)).toHaveTextContent('by luca');
  });

  it('shows no name for rows without a creator, and none for queued new ones', () => {
    const { unmount } = renderApp(
      <TransactionForm onDone={() => undefined} transaction={stored} />,
      asUser('u1'),
    );
    expect(screen.getByText(/^Created/)).not.toHaveTextContent('by');
    unmount();
    renderApp(
      <TransactionForm
        onDone={() => undefined}
        transaction={{ ...stored, pending: 'new', createdBy: { id: 'u2', username: 'anna' } }}
      />,
    );
    expect(screen.queryByText(/^Created/)).not.toBeInTheDocument();
  });
});

describe('TransactionForm conversion', () => {
  it('keeps amount, rate and destination amount in sync', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('tab', { name: 'Conversion' }));

    const amount = screen.getByLabelText('Amount');
    const rate = screen.getByLabelText('Rate');
    const destination = screen.getByLabelText('Destination amount');

    await user.type(amount, '100');
    await user.type(rate, '1.085');
    expect(destination).toHaveValue('108.50');

    await user.clear(destination);
    await user.type(destination, '200');
    expect(rate).toHaveValue('2');

    await user.clear(amount);
    await user.type(amount, '50');
    expect(destination).toHaveValue('100.00');
  });

  it('only enables save once the conversion is complete', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('tab', { name: 'Conversion' }));
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('Amount'), '10');
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('Destination amount'), '11');
    expect(save).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Account'), 'Main');
    expect(save).toBeEnabled();
  });

  it('allows a zero amount for expenses and earnings only', async () => {
    const user = userEvent.setup();
    show();
    await user.selectOptions(screen.getByLabelText('Account'), 'Main');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('Amount'), '0');
    expect(save).toBeEnabled();
    await user.click(screen.getByRole('tab', { name: 'Earning' }));
    expect(save).toBeEnabled();
    await user.click(screen.getByRole('tab', { name: 'Transfer' }));
    expect(save).toBeDisabled();
  });

  it('starts with no account chosen', () => {
    show();
    expect(screen.getByLabelText('Account')).toHaveValue('');
  });

  it('starts as an expense and requires a destination account for transfers', async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByRole('tab', { name: 'Expense' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: 'Transfer' }));
    await user.selectOptions(screen.getByLabelText('Account'), 'Main');
    await user.type(screen.getByLabelText('Amount'), '5');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('To account'), 'Wallet');
    expect(save).toBeEnabled();
  });
});

describe('TransactionForm account groups', () => {
  const at = (id: string, name: string, type: string, createdAt: string) => ({
    ...account(id, name),
    type,
    createdAt,
  });
  const seeded = [
    at('00000000-0000-4000-8000-00000000000a', 'Late check', 'checking', '2026-03-01T00:00:00Z'),
    at('00000000-0000-4000-8000-00000000000b', 'Zed', 'Zebra', '2026-01-01T00:00:00Z'),
    at('00000000-0000-4000-8000-00000000000c', 'Early check', 'checking', '2026-02-01T00:00:00Z'),
    at('00000000-0000-4000-8000-00000000000d', 'Purse', 'cash', '2026-04-01T00:00:00Z'),
    at('00000000-0000-4000-8000-00000000000e', 'Ant', 'Ant farm', '2026-01-01T00:00:00Z'),
  ];
  const groups = (select: HTMLElement) =>
    [...select.querySelectorAll('optgroup')].map((g) => [
      g.label,
      [...g.querySelectorAll('option')].map((o) => o.textContent),
    ]);

  it('groups by type in spec order, custom A->Z, oldest first inside a group', () => {
    renderApp(<TransactionForm onDone={() => undefined} />, (client) =>
      client.setQueryData(keys.accounts, seeded),
    );
    expect(groups(screen.getByLabelText('Account'))).toEqual([
      ['Cash', ['Purse']],
      ['Checking account', ['Early check', 'Late check']],
      ['Ant farm', ['Ant']],
      ['Zebra', ['Zed']],
    ]);
  });

  it('groups the destination account and leaves out the source', async () => {
    const user = userEvent.setup();
    renderApp(<TransactionForm onDone={() => undefined} />, (client) =>
      client.setQueryData(keys.accounts, seeded),
    );
    await user.click(screen.getByRole('tab', { name: 'Transfer' }));
    await user.selectOptions(screen.getByLabelText('Account'), 'Early check');
    expect(groups(screen.getByLabelText('To account'))).toEqual([
      ['Cash', ['Purse']],
      ['Checking account', ['Late check']],
      ['Ant farm', ['Ant']],
      ['Zebra', ['Zed']],
    ]);
  });
});
