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

/** Trims; maps a built-in key or legacy English label (any case) to its key; else returns the trimmed input. */
export function normalizeAccountType(input: string): string {
  const trimmed = input.trim();
  const lower = trimmed.toLowerCase();
  if (isBuiltinAccountType(lower)) return lower;
  return LEGACY_LABELS[lower] ?? trimmed;
}
