export type TransactionType = 'expense' | 'earning' | 'transfer' | 'conversion' | 'adjustment';

export const TRANSACTION_TYPES: readonly TransactionType[] = [
  'expense',
  'earning',
  'transfer',
  'conversion',
  'adjustment',
];

/** In-memory transaction row, amounts in minor units of the matching currency. */
export interface TransactionRecord {
  id: string;
  type: TransactionType;
  occurredAt: Date;
  currency: string;
  /** Positive for every type except `adjustment`, which is a signed difference. */
  amount: bigint;
  /** Source for expense/transfer, destination for earning, the account for conversion/adjustment. */
  accountId: string;
  destinationAccountId?: string | null;
  fee?: bigint | null;
  destinationCurrency?: string | null;
  destinationAmount?: bigint | null;
  categoryId?: string | null;
}

export interface CategoryNode {
  id: string;
  parentId: string | null;
  systemKey?: string | null;
  /** Statistics merge same-named categories; a node without a name is never merged. */
  name?: string;
  kind?: 'expense' | 'earning';
}
