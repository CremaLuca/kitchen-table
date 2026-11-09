import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { notePreview, TransactionRow } from '../components/transaction-row';
import type { Transaction } from '../lib/types';
import { accounts, renderApp } from './render';

const tx: Transaction = {
  id: '00000000-0000-4000-8000-0000000000dd',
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
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
};

const row = (notes: string | null) =>
  renderApp(
    <ul>
      <TransactionRow tx={{ ...tx, notes }} onSelect={() => undefined} />
    </ul>,
  );

describe('TransactionRow note', () => {
  it('shows a short note whole', () => {
    row('Monthly pass');
    expect(screen.getByText('Monthly pass')).toBeInTheDocument();
  });

  it('cuts a long note to 50 characters plus an ellipsis', () => {
    row('abcdefghijklmnopqrstuvwxyz'.repeat(2));
    expect(
      screen.getByText(`${'abcdefghijklmnopqrstuvwxyz'.repeat(2).slice(0, 50)}…`),
    ).toBeInTheDocument();
  });

  it('shows no note line without notes', () => {
    const { container } = row(null);
    expect(container.querySelectorAll('span.block')).toHaveLength(2);
  });
});

describe('notePreview', () => {
  it('keeps exactly 20 characters whole and flattens line breaks', () => {
    expect(notePreview('12345678901234567890')).toBe('12345678901234567890');
    expect(notePreview('a\n\nb')).toBe('a b');
    expect(notePreview(null)).toBe('');
  });
});
