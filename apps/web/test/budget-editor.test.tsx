import type { QueryClient } from '@tanstack/react-query';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { put } = vi.hoisted(() => ({ put: vi.fn() }));
vi.mock('../lib/api', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: { PUT: put },
}));

import { BudgetEditor } from '../components/budget-editor';
import { keys } from '../lib/queries';
import type { Category } from '../lib/types';
import { owners, renderApp, settings } from './render';

const category = (
  id: string,
  name: string,
  parentId: string | null = null,
  sortOrder = 0,
): Category => ({
  id,
  ownerType: 'user',
  ownerId: 'u1',
  kind: 'expense',
  name,
  parentId,
  sortOrder,
  system: false,
  capabilities: { write: true, manage: true },
  updatedAt: settings.updatedAt,
});

const seed = (client: QueryClient) =>
  client.setQueryData(keys.categories, [
    category('food', 'Food', null, 1),
    category('eating-out', 'Eating out', 'food', 1),
    category('groceries', 'Groceries', 'food', 0),
    category('fun', 'Fun', null, 0),
  ]);

beforeEach(() => {
  put.mockReset();
  put.mockResolvedValue({ data: {}, response: { ok: true } });
});

const open = async () => {
  const user = userEvent.setup();
  renderApp(
    <BudgetEditor open onOpenChange={() => undefined} budget={null} owner={owners[0]!} />,
    seed,
  );
  await user.selectOptions(await screen.findByLabelText('Category'), 'Food');
  await user.type(screen.getByLabelText('Amount'), '300');
  return user;
};

describe('budget editor', () => {
  it('offers only top-level categories and sub-categories of the parent card', async () => {
    const user = await open();
    const options = (el: HTMLElement) =>
      Array.from(el.querySelectorAll('option')).map((o) => o.textContent);
    expect(options(screen.getByLabelText('Category'))).toEqual(['Total', 'Fun', 'Food']);
    await user.click(screen.getByRole('button', { name: 'Add sub-category' }));
    expect(options(screen.getByLabelText('Sub-category'))).toEqual(['Groceries', 'Eating out']);
  });

  it('saves sub-categories as flat items in the parent currency', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Add sub-category' }));
    await user.type(screen.getAllByLabelText('Amount')[1]!, '120');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(put.mock.calls[0]![1].body.items).toEqual([
      { categoryId: 'food', currency: 'EUR', amount: '30000' },
      { categoryId: 'groceries', currency: 'EUR', amount: '12000' },
    ]);
  });

  it('names the parent when its sub-categories add up to more than its limit', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Add sub-category' }));
    await user.type(screen.getAllByLabelText('Amount')[1]!, '200');
    await user.click(screen.getByRole('button', { name: 'Add sub-category' }));
    await user.type(screen.getAllByLabelText('Amount')[2]!, '100.01');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText(/Sub-categories of Food add up to/)).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
  });

  it('removes sub-category cards together with their parent', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Add sub-category' }));
    await user.click(screen.getAllByRole('button', { name: 'Remove limit' })[0]!);
    expect(screen.queryByLabelText('Sub-category')).not.toBeInTheDocument();
  });
});
