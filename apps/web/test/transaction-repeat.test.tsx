import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { put, del } = vi.hoisted(() => ({ put: vi.fn(), del: vi.fn() }));
vi.mock('../lib/api', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: { PUT: put, DELETE: del },
}));

import { TransactionForm } from '../components/transaction-form';
import type { Transaction } from '../lib/types';
import { accounts, renderApp } from './render';

const ok = { data: {}, response: { ok: true } };

const occurrence: Transaction = {
  id: '00000000-0000-4000-8000-0000000000aa',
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
  repetitionId: '00000000-0000-4000-8000-0000000000bb',
  occurrenceDate: '2026-10-20',
  detached: false,
  repeat: { frequency: 'monthly', interval: 1, endDate: null },
  createdBy: null,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
};

beforeEach(() => {
  put.mockReset().mockResolvedValue(ok);
  del.mockReset().mockResolvedValue(ok);
});

describe('repeat controls', () => {
  it('shows interval and end date once a frequency is chosen and validates the interval', async () => {
    const user = userEvent.setup();
    renderApp(<TransactionForm onDone={() => undefined} />);
    expect(screen.queryByLabelText(/^Every N/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Account'), 'Main');
    await user.type(screen.getByLabelText('Amount'), '5');
    await user.click(screen.getByRole('button', { name: /^Repeat/ }));
    await user.selectOptions(screen.getByLabelText(/^Repeat/), 'Every week');
    const every = screen.getByLabelText(/^Every N/);
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    await user.clear(every);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(every, '2');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('sends the rule when creating a repeating transaction', async () => {
    const user = userEvent.setup();
    renderApp(<TransactionForm onDone={() => undefined} />);
    await user.selectOptions(screen.getByLabelText('Account'), 'Main');
    await user.type(screen.getByLabelText('Amount'), '5');
    await user.click(screen.getByRole('button', { name: /^Repeat/ }));
    await user.selectOptions(screen.getByLabelText(/^Repeat/), 'Every month');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(put).toHaveBeenCalledTimes(1);
    const args = put.mock.calls[0]![1];
    expect(args.body.repeat).toEqual({ frequency: 'monthly', interval: 1, endDate: null });
    expect(args.params.query).toEqual({});
  });

  it('starts collapsed for a new transaction and open for a series', () => {
    const { unmount } = renderApp(<TransactionForm onDone={() => undefined} />);
    expect(screen.getByRole('button', { name: /^Repeat/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    unmount();
    renderApp(<TransactionForm transaction={occurrence} onDone={() => undefined} />);
    expect(screen.getByRole('button', { name: /^Repeat/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('hides the repeat controls for balance adjustments', () => {
    renderApp(
      <TransactionForm
        onDone={() => undefined}
        transaction={{ ...occurrence, type: 'adjustment', repetitionId: null, repeat: null }}
      />,
    );
    expect(screen.queryByLabelText(/^Repeat/)).not.toBeInTheDocument();
  });
});

describe('scope dialog', () => {
  it('asks which occurrences to change and sends the chosen scope', async () => {
    const user = userEvent.setup();
    renderApp(<TransactionForm transaction={occurrence} onDone={() => undefined} />);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(put).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'This and following' }));
    expect(put).toHaveBeenCalledTimes(1);
    const args = put.mock.calls[0]![1];
    expect(args.params.query).toEqual({ scope: 'future' });
    expect(args.body.repeat).toMatchObject({ frequency: 'monthly' });
  });

  it('leaves the rule out when only this occurrence changes', async () => {
    const user = userEvent.setup();
    renderApp(<TransactionForm transaction={occurrence} onDone={() => undefined} />);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'Only this one' }));
    const args = put.mock.calls[0]![1];
    expect(args.params.query).toEqual({ scope: 'this' });
    expect(args.body.repeat).toBeUndefined();
  });

  it('offers to skip one occurrence when deleting', async () => {
    const user = userEvent.setup();
    renderApp(<TransactionForm transaction={occurrence} onDone={() => undefined} />);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(del).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Skip this one' }));
    expect(del.mock.calls[0]![1].params.query).toEqual({ scope: 'this' });
  });

  it('cancelling the dialog changes nothing', async () => {
    const user = userEvent.setup();
    renderApp(<TransactionForm transaction={occurrence} onDone={() => undefined} />);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(del).not.toHaveBeenCalled();
  });
});
