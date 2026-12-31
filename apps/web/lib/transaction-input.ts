import type { Frequency, Scope, TransactionInput, TransactionType } from './types';

export interface TransactionDraft {
  type: TransactionType;
  accountId: string;
  currency: string;
  amount: bigint | null;
  /** Value of the datetime-local input. */
  when: string;
  name: string;
  notes: string;
  tags: string[];
  categoryId: string;
  destinationAccountId: string;
  fee: bigint | null;
  destinationCurrency: string;
  destinationAmount: bigint | null;
  adjustMode: 'difference' | 'target';
  target: bigint | null;
  repeatFrequency: Frequency | '';
  repeatEvery: string;
  repeatUntil: string;
}

export function isValidDraft(d: TransactionDraft): boolean {
  if (!d.accountId || !d.currency || !d.when) return false;
  if (d.repeatFrequency && d.type !== 'adjustment') {
    if (!/^[1-9]\d{0,3}$/.test(d.repeatEvery)) return false;
    if (d.repeatUntil && d.repeatUntil < d.when.slice(0, 10)) return false;
  }
  switch (d.type) {
    case 'expense':
    case 'earning':
      return d.amount !== null && d.amount >= 0n;
    case 'transfer':
      return (
        d.amount !== null &&
        d.amount > 0n &&
        d.destinationAccountId !== '' &&
        d.destinationAccountId !== d.accountId
      );
    case 'conversion':
      return (
        d.amount !== null &&
        d.amount > 0n &&
        d.destinationCurrency !== '' &&
        d.destinationCurrency !== d.currency &&
        d.destinationAmount !== null &&
        d.destinationAmount > 0n
      );
    case 'adjustment':
      return d.adjustMode === 'target' ? d.target !== null : d.amount !== null && d.amount !== 0n;
  }
}

/** Request body for a valid draft. `updatedAt` is the stored version being edited, if any. */
export function buildTransactionInput(
  d: TransactionDraft,
  {
    occurredAt,
    updatedAt,
    scope,
  }: { occurredAt: string; updatedAt?: string | undefined; scope?: Scope | undefined },
): TransactionInput {
  const { type, amount } = d;
  const base = {
    accountId: d.accountId,
    occurredAt,
    currency: d.currency,
    name: d.name.trim() || null,
    notes: d.notes.trim() || null,
    tags: d.tags,
    ...(updatedAt ? { updatedAt } : {}),
    // A rule edit only makes sense for the whole series or from here on.
    ...(d.repeatFrequency && type !== 'adjustment' && scope !== 'this'
      ? {
          repeat: {
            frequency: d.repeatFrequency,
            interval: Number(d.repeatEvery),
            endDate: d.repeatUntil || null,
          },
        }
      : {}),
  };
  switch (type) {
    case 'expense':
    case 'earning':
      return { ...base, type, amount: String(amount), categoryId: d.categoryId || null };
    case 'transfer':
      return {
        ...base,
        type,
        amount: String(amount),
        destinationAccountId: d.destinationAccountId,
        ...(d.fee ? { fee: String(d.fee) } : {}),
      };
    case 'conversion':
      return {
        ...base,
        type,
        amount: String(amount),
        destinationCurrency: d.destinationCurrency,
        destinationAmount: String(d.destinationAmount),
      };
    case 'adjustment':
      return d.adjustMode === 'target'
        ? { ...base, type, targetBalance: String(d.target) }
        : { ...base, type, amount: String(amount) };
  }
}
