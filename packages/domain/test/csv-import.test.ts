import { describe, expect, it } from 'vitest';
import { DomainError, formatCsvRow, mapRow, parseCsv, readImportCsv, unescapeText } from '../src';

const HEADER =
  'datetime,type,name,notes,tags,category,subcategory,source_account,destination_account,source_currency,source_amount,destination_currency,destination_amount,fee,owner';

const cells = (o: Record<string, string>) => ({ datetime: '2026-10-10T10:00:00.000Z', ...o });
const ok = (o: Record<string, string>, tz = 'UTC') => {
  const r = mapRow(cells(o), tz);
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  return r.row;
};
const code = (o: Record<string, string>) => {
  const r = mapRow(cells(o), 'UTC');
  return r.ok ? 'ok' : r.code;
};

describe('parseCsv', () => {
  it('handles BOM, CRLF, quotes, quoted newlines and blank lines', () => {
    const text = '\uFEFFa,b\r\n"x, ""y""","l1\r\nl2"\r\n\r\nlast,\r\n';
    expect(parseCsv(text)).toEqual([['a', 'b'], ['x, "y"', 'l1\r\nl2'], [''], ['last', '']]);
  });

  it('accepts LF and a missing final newline', () => {
    expect(parseCsv('a\nb')).toEqual([['a'], ['b']]);
  });

  it('round trips with formatCsvRow', () => {
    const record = ['plain', 'a,b', 'say "hi"', 'two\nlines', ''];
    expect(parseCsv(formatCsvRow(record))).toEqual([record]);
  });

  it('rejects broken quoting', () => {
    expect(() => parseCsv('"open')).toThrow(DomainError);
    expect(() => parseCsv('"a"b')).toThrow(DomainError);
  });
});

describe('unescapeText', () => {
  it('removes the guard only before formula characters', () => {
    expect(unescapeText("'=SUM(A1)")).toBe('=SUM(A1)');
    expect(unescapeText("'-5")).toBe('-5');
    expect(unescapeText("'hello")).toBe("'hello");
    expect(unescapeText("it's")).toBe("it's");
  });
});

describe('mapRow', () => {
  it('maps an expense from the source side', () => {
    const r = ok({
      type: 'expense',
      name: "'=HYPERLINK(x)",
      tags: 'a; b;;',
      category: 'Food',
      subcategory: 'Groceries',
      source_account: 'Main',
      source_currency: 'eur',
      source_amount: '150.00',
      owner: 'bob',
    });
    expect(r).toMatchObject({
      kind: 'expense',
      name: '=HYPERLINK(x)',
      tags: ['a', 'b'],
      category: 'Food',
      subcategory: 'Groceries',
      account: 'Main',
      currency: 'EUR',
      amount: '150.00',
      owner: 'bob',
    });
    expect(r.occurredAt.toISOString()).toBe('2026-10-10T10:00:00.000Z');
  });

  it('maps an earning from the destination side', () => {
    expect(
      ok({
        type: 'earning',
        destination_account: 'Main',
        destination_currency: 'EUR',
        destination_amount: '70.00',
      }),
    ).toMatchObject({ kind: 'earning', account: 'Main', currency: 'EUR', amount: '70.00' });
  });

  it('maps a transfer with a fee, and a one-account transfer as conversion', () => {
    const t = ok({
      type: 'transfer',
      source_account: 'Main',
      destination_account: 'Savings',
      source_currency: 'EUR',
      source_amount: '10.00',
      destination_currency: 'EUR',
      destination_amount: '10',
      fee: '2.00',
    });
    expect(t).toMatchObject({ kind: 'transfer', destinationAccount: 'Savings', fee: '2.00' });
    const c = ok({
      type: 'transfer',
      source_account: 'main',
      destination_account: 'Main',
      source_currency: 'EUR',
      source_amount: '50.00',
      destination_currency: 'USD',
      destination_amount: '55.00',
    });
    expect(c).toMatchObject({
      kind: 'conversion',
      currency: 'EUR',
      destinationCurrency: 'USD',
      destinationAmount: '55.00',
    });
  });

  it('keeps the sign of an adjustment', () => {
    const base = { type: 'adjustment', source_account: 'Main', source_currency: 'EUR' };
    expect(ok({ ...base, source_amount: '-3.50' })).toMatchObject({
      kind: 'adjustment',
      amount: '-3.50',
    });
    expect(ok({ ...base, source_amount: '+3.50' }).amount).toBe('3.50');
    expect(code({ ...base, source_amount: '0' })).toBe('invalid_amount');
  });

  it('reports bad rows with a code', () => {
    const e = { source_account: 'Main', source_currency: 'EUR' };
    expect(code({ type: 'loan', ...e, source_amount: '1' })).toBe('invalid_type');
    expect(code({ type: 'expense', ...e, source_amount: '1,5' })).toBe('invalid_amount');
    expect(code({ type: 'expense', ...e, source_amount: '-1' })).toBe('invalid_amount');
    expect(code({ type: 'expense', ...e, source_amount: '' })).toBe('invalid_amount');
    expect(ok({ type: 'expense', ...e, source_amount: '0' }).amount).toBe('0');
    expect(
      ok({
        type: 'earning',
        destination_account: 'Main',
        destination_currency: 'EUR',
        destination_amount: '0.00',
      }).amount,
    ).toBe('0.00');
    expect(
      code({
        type: 'transfer',
        source_account: 'A',
        destination_account: 'B',
        source_currency: 'EUR',
        source_amount: '0',
        destination_currency: 'EUR',
        destination_amount: '0',
      }),
    ).toBe('invalid_amount');
    expect(code({ type: 'expense', ...e, source_currency: 'e', source_amount: '1' })).toBe(
      'invalid_currency',
    );
    expect(code({ type: 'expense', source_currency: 'EUR', source_amount: '1' })).toBe(
      'missing_account',
    );
    expect(code({ type: 'expense', ...e, source_amount: '1', subcategory: 'x' })).toBe(
      'invalid_category',
    );
    expect(code({ type: 'expense', ...e, source_amount: '1', datetime: 'yesterday' })).toBe(
      'invalid_datetime',
    );
    const t = {
      type: 'transfer',
      source_account: 'A',
      destination_account: 'B',
      source_currency: 'EUR',
    };
    expect(
      code({ ...t, source_amount: '1', destination_currency: 'USD', destination_amount: '1' }),
    ).toBe('currency_mismatch');
    expect(
      code({ ...t, source_amount: '1', destination_currency: 'EUR', destination_amount: '2' }),
    ).toBe('amount_mismatch');
    expect(
      code({
        ...t,
        destination_account: 'a',
        source_amount: '1',
        destination_currency: 'EUR',
        destination_amount: '1',
      }),
    ).toBe('same_account');
    expect(
      code({
        ...t,
        source_amount: '1',
        destination_currency: 'EUR',
        destination_amount: '1',
        fee: '-1',
      }),
    ).toBe('invalid_amount');
  });

  it('reads dates and local times in the user timezone', () => {
    const e = { type: 'expense', source_account: 'M', source_currency: 'EUR', source_amount: '1' };
    const at = (datetime: string, tz: string) =>
      ok({ ...e, datetime }, tz).occurredAt.toISOString();
    expect(at('2026-07-01', 'Europe/Rome')).toBe('2026-06-30T22:00:00.000Z');
    expect(at('2026-07-01 08:30', 'Europe/Rome')).toBe('2026-07-01T06:30:00.000Z');
    expect(at('2026-07-01T08:30:15', 'UTC')).toBe('2026-07-01T08:30:15.000Z');
    expect(at('2026-07-01T08:30:00+02:00', 'UTC')).toBe('2026-07-01T06:30:00.000Z');
    expect(code({ ...e, datetime: '2026-02-30' })).toBe('invalid_datetime');
    expect(code({ ...e, datetime: '2026-02-03 25:00' })).toBe('invalid_datetime');
  });
});

describe('readImportCsv', () => {
  it('numbers rows from the header, skips blanks, tolerates missing optional columns', () => {
    const csv = [
      'datetime,type,source_account,source_currency,source_amount',
      '2026-10-10T10:00:00Z,expense,Main,EUR,1.00',
      '',
      '2026-10-11T10:00:00Z,nope,Main,EUR,1.00',
    ].join('\r\n');
    const rows = readImportCsv(csv, 'UTC');
    expect(rows.map((r) => [r.row, r.result.ok])).toEqual([
      [2, true],
      [4, false],
    ]);
  });

  it('accepts the full export header', () => {
    const csv = `\uFEFF${HEADER}\r\n2026-10-10T10:00:00.000Z,expense,"a\nb",,,,,Main,,EUR,1.00,,,,bob\r\n`;
    const [row] = readImportCsv(csv, 'UTC');
    expect(row!.result).toMatchObject({ ok: true, row: { name: 'a\nb', owner: 'bob' } });
  });

  it('rejects a file without the key columns', () => {
    expect(() => readImportCsv('foo,bar\r\n1,2', 'UTC')).toThrow(DomainError);
    expect(() => readImportCsv('', 'UTC')).toThrow(DomainError);
  });
});
