import { describe, expect, it } from 'vitest';
import { ACCOUNT_TYPE_KEYS, isBuiltinAccountType, normalizeAccountType } from '../src';

describe('account types', () => {
  it('knows built-in keys', () => {
    for (const k of ACCOUNT_TYPE_KEYS) expect(isBuiltinAccountType(k)).toBe(true);
    expect(isBuiltinAccountType('Cash')).toBe(false);
    expect(isBuiltinAccountType('crypto')).toBe(false);
  });

  it('maps keys and legacy labels to keys', () => {
    expect(normalizeAccountType('Cash')).toBe('cash');
    expect(normalizeAccountType(' SAVINGS ')).toBe('savings');
    expect(normalizeAccountType('Checking account')).toBe('checking');
    expect(normalizeAccountType('checking')).toBe('checking');
  });

  it('keeps custom types as typed, trimmed', () => {
    expect(normalizeAccountType('  Crypto ')).toBe('Crypto');
  });
});
