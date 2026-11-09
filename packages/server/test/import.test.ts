import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS } from '../src/services/import';
import { startTestApp, type Client, type TestApp } from './harness';

const HEADER =
  'datetime,type,name,notes,tags,category,subcategory,source_account,destination_account,source_currency,source_amount,destination_currency,destination_amount,fee,owner';
const OLD_HEADER = HEADER.replace(',owner', '');

let t: TestApp;
let bob: Client;
let carol: Client;
let dave: Client;
let erin: Client;
const id = () => randomUUID();

const file = (header: string, ...lines: string[]) => `${[header, ...lines].join('\r\n')}\r\n`;
const IMPORT = '/api/v1/transactions/import';
const PREVIEW = '/api/v1/transactions/import/preview';
const names = async (c: Client) =>
  ((await c.get('/api/v1/transactions?limit=200')).body.items as { name: string | null }[])
    .map((i) => i.name)
    .sort();
const accountNames = async (c: Client) =>
  ((await c.get('/api/v1/accounts')).body as { name: string }[]).map((a) => a.name).sort();

beforeAll(async () => {
  t = await startTestApp(new Date('2026-10-25T12:00:00Z'));
  bob = await t.newUser('bob');
  carol = await t.newUser('carol');
  dave = await t.newUser('dave');
  erin = await t.newUser('erin');
});
afterAll(() => t.close());

describe('round trip', () => {
  it('imports what the export wrote, for every type, with the owner column', async () => {
    const main = id();
    const savings = id();
    const hidden = id();
    const put = (path: string, body: unknown) => bob.put(path, body);
    await put(`/api/v1/accounts/${main}`, {
      name: 'Main',
      type: 'checking',
      defaultCurrency: 'EUR',
    });
    await put(`/api/v1/accounts/${savings}`, {
      name: 'Savings',
      type: 'savings',
      defaultCurrency: 'EUR',
    });
    await put(`/api/v1/accounts/${hidden}`, {
      name: 'Hidden',
      type: 'cash',
      defaultCurrency: 'EUR',
      hidden: true,
    });
    const cat: Record<string, string> = {};
    for (const c of (await bob.get('/api/v1/categories')).body) cat[c.name] = c.id;
    const tx = (body: Record<string, unknown>) =>
      put(`/api/v1/transactions/${id()}`, { currency: 'EUR', accountId: main, ...body });
    await tx({
      type: 'expense',
      amount: '15000',
      occurredAt: '2026-10-10T10:00:00Z',
      categoryId: cat['Groceries'],
      name: 'Weekly, "market"',
      notes: 'line 1\nline 2',
      tags: ['food', 'weekly'],
    });
    await tx({
      type: 'expense',
      amount: '99',
      occurredAt: '2026-10-11T10:00:00Z',
      name: '=SUM(A1)',
    });
    await tx({
      type: 'expense',
      amount: '500',
      occurredAt: '2026-10-12T10:00:00Z',
      accountId: hidden,
    });
    await tx({
      type: 'earning',
      amount: '7000',
      occurredAt: '2026-10-05T08:00:00Z',
      categoryId: cat['Salary'],
      name: 'October salary',
    });
    await tx({
      type: 'transfer',
      amount: '1000',
      fee: '200',
      destinationAccountId: savings,
      occurredAt: '2026-10-13T10:00:00Z',
    });
    await tx({
      type: 'conversion',
      amount: '5000',
      destinationCurrency: 'USD',
      destinationAmount: '5500',
      occurredAt: '2026-10-14T10:00:00Z',
    });
    await tx({ type: 'adjustment', amount: '300000', occurredAt: '2026-10-02T10:00:00Z' });
    await tx({
      type: 'adjustment',
      amount: '-250',
      occurredAt: '2026-10-03T10:00:00Z',
      accountId: savings,
    });

    const before = (await bob.get('/api/v1/transactions/export.csv')).body as string;
    const balancesBefore = (await bob.get('/api/v1/balances')).body.accounts.map((a: any) => [
      a.name,
      a.balances,
    ]);
    for (const a of [main, savings, hidden]) await bob.delete(`/api/v1/accounts/${a}`);
    expect(await names(bob)).toEqual([]);

    const res = await bob.postCsv(IMPORT, before);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ dryRun: false, created: 8, skipped: 0, failed: [] });
    expect(res.body.entities.accounts.map((a: any) => a.name).sort()).toEqual([
      'Hidden',
      'Main',
      'Savings',
    ]);
    expect((await bob.get('/api/v1/transactions/export.csv')).body).toBe(before);
    const balancesAfter = (await bob.get('/api/v1/balances')).body.accounts.map((a: any) => [
      a.name,
      a.balances,
    ]);
    expect(balancesAfter.sort()).toEqual(balancesBefore.sort());

    const again = await bob.postCsv(IMPORT, before);
    expect(again.body).toMatchObject({ created: 0, skipped: 8, failed: [] });
  });
});

describe('missing entities', () => {
  it('creates accounts, categories, tags and currencies with the right precision', async () => {
    const csv = file(
      OLD_HEADER,
      '2026-10-10T10:00:00Z,expense,Ramen,,trip;food,Travel,Meals,Wallet,,JPY,1500,,,',
      '2026-10-11T10:00:00Z,earning,Gift,,,Presents,,,Wallet,JPY,200,JPY,200,',
      '2026-10-12T10:00:00Z,expense,Token,,,,,Wallet,,XTST,1.250,,,',
      '2026-10-13T10:00:00Z,expense,Token two,,,,,Wallet,,XTST,0.5,,,',
      '2026-10-14T10:00:00Z,expense,Too precise,,,,,Wallet,,JPY,1.5,,,',
    );
    const res = await carol.postCsv(IMPORT, csv);
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(4);
    expect(res.body.failed).toEqual([
      expect.objectContaining({ row: 6, code: 'too_many_decimals' }),
    ]);
    expect(res.body.entities).toMatchObject({
      accounts: [{ owner: 'carol', name: 'Wallet' }],
      categories: [
        { owner: 'carol', name: 'Travel' },
        { owner: 'carol', name: 'Travel / Meals' },
        { owner: 'carol', name: 'Presents' },
      ],
      currencies: [
        { owner: 'carol', name: 'JPY' },
        { owner: 'carol', name: 'XTST' },
      ],
    });
    expect(res.body.entities.tags.map((x: any) => x.name).sort()).toEqual(['food', 'trip']);

    const currencies = (await carol.get('/api/v1/currencies')).body as any[];
    const precision = (code: string) => currencies.find((c) => c.code === code)?.precision;
    expect(precision('JPY')).toBe(0);
    expect(precision('XTST')).toBe(3);
    const wallet = (await carol.get('/api/v1/accounts')).body.find((a: any) => a.name === 'Wallet');
    expect(wallet).toMatchObject({ type: 'cash', defaultCurrency: 'JPY' });
    const items = (await carol.get('/api/v1/transactions')).body.items as any[];
    expect(items.find((i) => i.name === 'Ramen')).toMatchObject({
      amount: '1500',
      tags: ['food', 'trip'],
    });
    expect(items.find((i) => i.name === 'Token')).toMatchObject({ amount: '1250' });
  });

  it('reuses categories and accounts case-insensitively and rejects ambiguous names', async () => {
    const a = id();
    const b = id();
    await erin.put(`/api/v1/accounts/${a}`, { name: 'Twin', type: 'cash', defaultCurrency: 'EUR' });
    await erin.put(`/api/v1/accounts/${b}`, { name: 'twin', type: 'cash', defaultCurrency: 'EUR' });
    const solo = id();
    await erin.put(`/api/v1/accounts/${solo}`, {
      name: 'Solo',
      type: 'cash',
      defaultCurrency: 'EUR',
    });
    const csv = file(
      OLD_HEADER,
      '2026-10-10T10:00:00Z,expense,A,,,food & DRINKS,GROCERIES,Twin,,EUR,1,,,',
      '2026-10-10T11:00:00Z,expense,B,,,FOOD & DRINKS,groceries,SOLO,,EUR,2,,,',
    );
    const res = await erin.postCsv(IMPORT, csv);
    expect(res.body.created).toBe(1);
    expect(res.body.failed).toEqual([
      expect.objectContaining({ row: 2, code: 'ambiguous_account' }),
    ]);
    expect(res.body.entities.categories).toEqual([]);
    expect(res.body.entities.accounts).toEqual([]);
  });

  it('never creates or assigns the Fees category', async () => {
    const csv = file(OLD_HEADER, '2026-10-10T10:00:00Z,expense,Fee,,,Fees,,Wallet,,EUR,1,,,');
    const res = await erin.postCsv(IMPORT, csv);
    expect(res.body.failed).toEqual([expect.objectContaining({ code: 'system_category' })]);
  });
});

describe('duplicates', () => {
  const csv = file(
    OLD_HEADER,
    '2026-10-10T10:00:00Z,expense,Same,,,,,Dup,,EUR,3.00,,,',
    '2026-10-10T10:00:00Z,expense,Other,,,,,Dup,,EUR,3.00,,,',
  );

  it('skips matching rows by default and imports them on request', async () => {
    const first = await dave.postCsv(IMPORT, csv);
    expect(first.body).toMatchObject({ created: 2, skipped: 0 });
    const skip = await dave.postCsv(IMPORT, csv);
    expect(skip.body).toMatchObject({ created: 0, skipped: 2 });
    const again = await dave.postCsv(`${IMPORT}?duplicates=import`, csv);
    expect(again.body).toMatchObject({ created: 2, skipped: 0 });
    expect((await names(dave)).filter((n) => n === 'Same')).toHaveLength(2);
  });
});

describe('failures', () => {
  it('imports good rows and reports bad ones with row numbers and codes', async () => {
    const csv = file(
      OLD_HEADER,
      '2026-10-10T10:00:00Z,expense,Fine,,,,,Mixed,,EUR,1.00,,,',
      'yesterday,expense,Bad date,,,,,Mixed,,EUR,1.00,,,',
      '2026-10-10T10:00:00Z,expense,Bad amount,,,,,Mixed,,EUR,"1,5",,,',
      '',
      '2026-10-10T10:00:00Z,loan,Bad type,,,,,Mixed,,EUR,1.00,,,',
      '2026-10-11T10:00:00Z,adjustment,Zero,,,,,Mixed,,EUR,0,,,',
      '2026-10-11T10:00:00Z,expense,Also fine,,,,,Mixed,,EUR,2.00,,,',
    );
    const res = await bob.postCsv(IMPORT, csv);
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(2);
    expect(res.body.failed.map((f: any) => [f.row, f.code])).toEqual([
      [3, 'invalid_datetime'],
      [4, 'invalid_amount'],
      [6, 'invalid_type'],
      [7, 'invalid_amount'],
    ]);
  });

  it('rejects a file that is not an export', async () => {
    const res = await bob.postCsv(IMPORT, 'foo,bar\r\n1,2\r\n');
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('invalid_csv');
  });

  it('rejects files over the size and row limits', async () => {
    const big = await bob.postCsv(IMPORT, `${HEADER}\r\n${'x'.repeat(MAX_IMPORT_BYTES)}`);
    expect(big.status).toBe(422);
    expect(big.body.code).toBe('import_too_large');
    const row = '2026-10-10T10:00:00Z,expense,,,,,,A,,EUR,1,,,,\r\n';
    const many = await bob.postCsv(IMPORT, `${HEADER}\r\n${row.repeat(MAX_IMPORT_ROWS + 1)}`);
    expect(many.status).toBe(422);
    expect(many.body.code).toBe('import_too_many_rows');
  });
});

describe('owners and permissions', () => {
  let group: string;

  beforeAll(async () => {
    group = (await carol.post('/api/v1/groups', { name: 'Flat' })).body.id;
    await carol.post(`/api/v1/groups/${group}/members`, { userId: bob.userId, role: 'editor' });
    await carol.post(`/api/v1/groups/${group}/members`, { userId: dave.userId, role: 'viewer' });
  });

  it('writes rows to the owner named in the file or chosen as default', async () => {
    const csv = file(
      HEADER,
      '2026-10-10T10:00:00Z,expense,For flat,,,,,Joint,,EUR,5.00,,,,Flat',
      '2026-10-10T11:00:00Z,expense,For me,,,,,Pocket,,EUR,6.00,,,,',
    );
    const res = await bob.postCsv(IMPORT, csv);
    expect(res.body).toMatchObject({ created: 2, failed: [] });
    const accounts = (await bob.get('/api/v1/accounts')).body as any[];
    expect(accounts.find((a) => a.name === 'Joint')).toMatchObject({
      ownerType: 'group',
      ownerId: group,
    });
    expect(accounts.find((a) => a.name === 'Pocket')).toMatchObject({
      ownerType: 'user',
      ownerId: bob.userId,
    });

    const fallback = file(
      OLD_HEADER,
      '2026-10-12T10:00:00Z,expense,Default flat,,,,,Joint,,EUR,1.00,,,',
    );
    const viaDefault = await bob.postCsv(`${IMPORT}?ownerType=group&ownerId=${group}`, fallback);
    expect(viaDefault.body.created).toBe(1);
    expect((await carol.get('/api/v1/transactions')).body.items.map((i: any) => i.name)).toContain(
      'Default flat',
    );
  });

  it('fails rows for unknown, unwritable or unmatched owners; viewers cannot import', async () => {
    const csv = file(
      HEADER,
      '2026-10-10T10:00:00Z,expense,Nobody,,,,,Joint,,EUR,1.00,,,,Nobody',
      '2026-10-10T10:00:00Z,expense,Viewer row,,,,,Joint,,EUR,1.00,,,,Flat',
    );
    const res = await dave.postCsv(IMPORT, csv);
    expect(res.body.failed.map((f: any) => f.code)).toEqual([
      'unknown_owner',
      'owner_not_writable',
    ]);
    expect(res.body.created).toBe(0);
    const forbidden = await dave.postCsv(
      `${IMPORT}?ownerType=group&ownerId=${group}`,
      file(OLD_HEADER),
    );
    expect(forbidden.status).toBe(403);
  });
});

describe('preview', () => {
  it('reports what an import would do and writes nothing', async () => {
    const csv = file(
      OLD_HEADER,
      '2026-10-10T10:00:00Z,expense,Preview a,,newtag,Brand new,,Fresh,,CHF,10.50,,,',
      '2026-10-11T10:00:00Z,expense,Preview b,,,,,Fresh,,CHF,2.00,,,',
      '2026-10-11T10:00:00Z,expense,Preview b,,,,,Fresh,,CHF,2.00,,,',
      'bad,expense,x,,,,,Fresh,,CHF,1,,,',
    );
    const accountsBefore = await accountNames(erin);
    const categoriesBefore = (await erin.get('/api/v1/categories')).body.length;
    const currenciesBefore = (await erin.get('/api/v1/currencies')).body.length;
    const txBefore = (await names(erin)).length;

    const preview = await erin.postCsv(PREVIEW, csv);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ dryRun: true, created: 2, skipped: 1 });
    expect(preview.body.failed).toEqual([
      expect.objectContaining({ row: 5, code: 'invalid_datetime' }),
    ]);
    expect(preview.body.entities.accounts).toEqual([{ owner: 'erin', name: 'Fresh' }]);
    expect(preview.body.entities.currencies).toEqual([{ owner: 'erin', name: 'CHF' }]);

    expect(await accountNames(erin)).toEqual(accountsBefore);
    expect((await erin.get('/api/v1/categories')).body).toHaveLength(categoriesBefore);
    expect((await erin.get('/api/v1/currencies')).body).toHaveLength(currenciesBefore);
    expect(await names(erin)).toHaveLength(txBefore);

    const real = await erin.postCsv(IMPORT, csv);
    expect(real.body).toMatchObject({ created: 2, skipped: 1, entities: preview.body.entities });
    expect(
      (await erin.get('/api/v1/currencies')).body.find((c: any) => c.code === 'CHF'),
    ).toMatchObject({
      precision: 2,
    });
  });
});

describe('notifications', () => {
  it('sends one summary per shared owner instead of one per row', async () => {
    const owner = await t.newUser('frank');
    const member = await t.newUser('gina');
    const g = (await owner.post('/api/v1/groups', { name: 'Trip' })).body.id;
    await owner.post(`/api/v1/groups/${g}/members`, { userId: member.userId, role: 'editor' });
    const csv = file(
      HEADER,
      '2026-10-10T10:00:00Z,expense,One,,,,,Kitty,,EUR,1.00,,,,Trip',
      '2026-10-10T11:00:00Z,expense,Two,,,,,Kitty,,EUR,2.00,,,,Trip',
      '2026-10-10T12:00:00Z,expense,Mine,,,,,Own,,EUR,3.00,,,,',
    );
    const res = await owner.postCsv(IMPORT, csv);
    expect(res.body.created).toBe(3);
    const inbox = (await member.get('/api/v1/notifications')).body as any[];
    expect(inbox.map((n) => n.type)).toEqual(['import_summary']);
    expect(inbox[0].body).toContain('2');
    expect((await owner.get('/api/v1/notifications')).body).toHaveLength(0);

    const dry = await owner.postCsv(PREVIEW, csv.replace(/One|Two/g, 'Dry'));
    expect(dry.body.created).toBe(2);
    expect((await member.get('/api/v1/notifications')).body).toHaveLength(1);
  });
});
