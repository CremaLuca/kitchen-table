import type { QueryClient } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { put, post, del, get } = vi.hoisted(() => ({
  put: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  get: vi.fn(),
}));
vi.mock('../lib/api', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: { PUT: put, POST: post, DELETE: del, GET: get },
}));

import { CategoriesSection } from '../components/settings/categories';
import { keys } from '../lib/queries';
import type { Category } from '../lib/types';
import { owners, renderApp, settings } from './render';

const category = (
  id: string,
  name: string,
  sortOrder: number,
  extra: Partial<Category> = {},
): Category => ({
  id,
  ownerType: 'user',
  ownerId: 'u1',
  kind: 'expense',
  name,
  parentId: null,
  sortOrder,
  system: false,
  capabilities: { write: true, manage: true },
  updatedAt: settings.updatedAt,
  ...extra,
});

const seed =
  (manage = true) =>
  (client: QueryClient) => {
    client.setQueryData(keys.owners, owners);
    client.setQueryData(
      keys.categories,
      [
        category('food', 'Food', 0),
        category('fun', 'Fun', 1),
        category('kid', 'Snacks', 0, { parentId: 'food' }),
        category('kid2', 'Chips', 1, { parentId: 'food' }),
        category('salary', 'Salary', 0, { kind: 'earning' }),
        category('fees', 'Fees', 0, { system: true }),
      ].map((c) => ({ ...c, capabilities: { write: true, manage } })),
    );
  };

const shownNames = () =>
  Array.from(document.querySelectorAll('span.font-medium')).map((e) => e.textContent);
const nameEl = (name: string) =>
  screen.getAllByText(name).find((e) => e.classList.contains('font-medium'))!;

const usageOf =
  (data: { transactionCount: number; seriesCount: number }) => async (path: string) => {
    if (!path.endsWith('/usage')) throw new Error('not mocked');
    return { data, response: { ok: true } };
  };

beforeEach(() => {
  put.mockReset().mockResolvedValue({ data: {}, response: { ok: true } });
  post.mockReset().mockResolvedValue({ data: undefined, response: { ok: true } });
  del.mockReset().mockResolvedValue({ data: undefined, response: { ok: true } });
  get.mockReset().mockImplementation(usageOf({ transactionCount: 0, seriesCount: 0 }));
});

describe('categories settings', () => {
  it('says a category has no transactions and allows deleting it', async () => {
    const user = userEvent.setup();
    renderApp(<CategoriesSection />, seed());
    await user.click(screen.getAllByRole('button', { name: 'Delete category' })[0]!);
    expect(await screen.findByText('This category has no transactions.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled();
  });

  it('warns about transactions with a search link and blocks deleting', async () => {
    get.mockImplementation(usageOf({ transactionCount: 3, seriesCount: 0 }));
    const user = userEvent.setup();
    renderApp(<CategoriesSection />, seed());
    await user.click(screen.getAllByRole('button', { name: 'Delete category' })[0]!);
    expect(await screen.findByText(/has 3 transactions and cannot be deleted/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Show transactions' })).toHaveAttribute(
      'href',
      `/search?q=${encodeURIComponent('_category: "Food"')}`,
    );
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
  });

  it('links every category to a search for it', () => {
    renderApp(<CategoriesSection />, seed());
    const links = screen.getAllByRole('link', { name: 'Search transactions in this category' });
    expect(links[0]).toHaveAttribute(
      'href',
      `/search?q=${encodeURIComponent('_category: "Food"')}`,
    );
  });

  it('asks for confirmation before deleting a category', async () => {
    const user = userEvent.setup();
    renderApp(<CategoriesSection />, seed());
    await user.click(screen.getAllByRole('button', { name: 'Delete category' })[0]!);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(del).not.toHaveBeenCalled();
    await user.click(screen.getAllByRole('button', { name: 'Delete category' })[0]!);
    expect(screen.getByText('Delete this category?')).toBeInTheDocument();
    await screen.findByText('This category has no transactions.');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(del).toHaveBeenCalledTimes(1);
    expect(del.mock.calls[0]![1]).toEqual({ params: { path: { id: 'food' } } });
  });

  it('moves a category down and sends the new sibling order', async () => {
    const user = userEvent.setup();
    renderApp(<CategoriesSection />, seed());
    await user.click(screen.getAllByRole('button', { name: 'Move down' })[0]!);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![0]).toBe('/api/v1/categories/reorder');
    expect(post.mock.calls[0]![1].body).toMatchObject({
      kind: 'expense',
      parentId: null,
      ids: ['fun', 'food'],
    });
    expect(shownNames().slice(0, 4)).toEqual(['Fun', 'Food', 'Snacks', 'Chips']);
  });

  it('reorders sub-categories within their parent', async () => {
    const user = userEvent.setup();
    renderApp(<CategoriesSection />, seed());
    await user.click(screen.getAllByRole('button', { name: 'Move down' })[1]!);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![1].body).toMatchObject({
      kind: 'expense',
      parentId: 'food',
      ids: ['kid2', 'kid'],
    });
  });

  it('disables moving past the ends', () => {
    renderApp(<CategoriesSection />, seed());
    const up = screen.getAllByRole('button', { name: 'Move up' });
    const down = screen.getAllByRole('button', { name: 'Move down' });
    // Order: Food, Snacks, Chips, Fun, Salary
    expect(up.map((b) => (b as HTMLButtonElement).disabled)).toEqual([
      true,
      true,
      false,
      false,
      true,
    ]);
    expect(down.map((b) => (b as HTMLButtonElement).disabled)).toEqual([
      false,
      false,
      true,
      true,
      true,
    ]);
  });

  it('colors expense and earning sections with the appearance tokens', () => {
    renderApp(<CategoriesSection />, seed());
    expect(screen.getByRole('heading', { name: 'Expense categories' })).toHaveClass('text-expense');
    expect(screen.getByRole('heading', { name: 'Earning categories' })).toHaveClass('text-earning');
    expect(nameEl('Food')).toHaveClass('text-expense');
    expect(nameEl('Salary')).toHaveClass('text-earning');
    expect(nameEl('Salary').closest('[data-kind]')).toHaveClass('border-earning');
  });

  it('hides reorder controls without manage permission', () => {
    renderApp(<CategoriesSection />, seed(false));
    expect(screen.queryByRole('button', { name: 'Move up' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move down' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Drag to reorder' })).not.toBeInTheDocument();
  });

  it('keeps the system category last and not reorderable', () => {
    renderApp(<CategoriesSection />, seed());
    const fees = screen.getByText('Fees');
    expect(fees.closest('li')?.querySelector('button')).toBeNull();
  });
});
