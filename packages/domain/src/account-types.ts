export const ACCOUNT_TYPE_KEYS = [
  'cash',
  'checking',
  'savings',
  'investments',
  'benefits',
  'lending',
] as const;

export type AccountTypeKey = (typeof ACCOUNT_TYPE_KEYS)[number];

const LEGACY_LABELS: Record<string, AccountTypeKey> = {
  'checking account': 'checking',
};

export function isBuiltinAccountType(value: string): value is AccountTypeKey {
  return (ACCOUNT_TYPE_KEYS as readonly string[]).includes(value);
}

/** Built-ins in spec order, then custom types A->Z. */
export function compareAccountTypes(a: string, b: string): number {
  const ia = (ACCOUNT_TYPE_KEYS as readonly string[]).indexOf(a);
  const ib = (ACCOUNT_TYPE_KEYS as readonly string[]).indexOf(b);
  if (ia >= 0 && ib >= 0) return ia - ib;
  if (ia >= 0) return -1;
  if (ib >= 0) return 1;
  return a.localeCompare(b);
}

/** Trims; maps a built-in key or legacy English label (any case) to its key; else returns the trimmed input. */
export function normalizeAccountType(input: string): string {
  const trimmed = input.trim();
  const lower = trimmed.toLowerCase();
  if (isBuiltinAccountType(lower)) return lower;
  return LEGACY_LABELS[lower] ?? trimmed;
}
