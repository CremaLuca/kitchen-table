import type { Language } from '../config';
import type { Db } from '../db';
import { categories, currencies, type OwnerType } from '../db/schema';
import {
  currencySeed,
  EARNING_CATEGORY_SEEDS,
  EXPENSE_CATEGORY_SEEDS,
  FEES_CATEGORY_NAME,
  FEES_SYSTEM_KEY,
  type CategorySeed,
} from '../i18n/defaults';

/** Seeds an owner's currencies and categories from the translated instance defaults. */
export async function seedOwner(
  db: Db,
  owner: { ownerType: OwnerType; ownerId: string },
  language: Language,
  currencyCodes: readonly string[],
): Promise<void> {
  await db
    .insert(currencies)
    .values(
      currencyCodes.map(currencySeed).map((c) => ({
        ...owner,
        code: c.code,
        name: c.name[language],
        precision: c.precision,
        isCustom: false,
      })),
    )
    .onConflictDoNothing();

  const rows: (typeof categories.$inferInsert)[] = [];
  const addTree = (kind: 'expense' | 'earning', seeds: readonly CategorySeed[]) => {
    seeds.forEach((seed, index) => {
      const id = crypto.randomUUID();
      rows.push({ id, ...owner, kind, name: seed.name[language], sortOrder: index });
      (seed.children ?? []).forEach((child, childIndex) => {
        rows.push({
          ...owner,
          kind,
          name: child.name[language],
          parentId: id,
          sortOrder: childIndex,
        });
      });
    });
  };
  addTree('expense', EXPENSE_CATEGORY_SEEDS);
  addTree('earning', EARNING_CATEGORY_SEEDS);
  rows.push({
    ...owner,
    kind: 'expense',
    name: FEES_CATEGORY_NAME[language],
    systemKey: FEES_SYSTEM_KEY,
  });
  await db.insert(categories).values(rows);
}
