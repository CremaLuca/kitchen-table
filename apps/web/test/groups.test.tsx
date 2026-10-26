import type { QueryClient } from '@tanstack/react-query';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { put, post, del } = vi.hoisted(() => ({ put: vi.fn(), post: vi.fn(), del: vi.fn() }));
vi.mock('../lib/api', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: { PUT: put, POST: post, DELETE: del },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { AccountSheet } from '../components/account-sheet';
import { GroupDetail } from '../components/group-detail';
import { TransactionForm } from '../components/transaction-form';
import { keys } from '../lib/queries';
import type { Account, Category, Currency, Group, Owner } from '../lib/types';
import { account, currencies, owners, renderApp, settings } from './render';

const group = { ownerType: 'group', ownerId: 'g1' } as const;
const caps = { editor: { write: true, manage: false }, viewer: { write: false, manage: false } };

const groupAccount = (id: string, name: string, role: 'editor' | 'viewer'): Account => ({
  ...account(id, name),
  ...group,
  capabilities: caps[role],
});

const category = (
  id: string,
  name: string,
  owner: { ownerType: 'user' | 'group'; ownerId: string },
) =>
  ({
    id,
    ...owner,
    kind: 'expense',
    name,
    parentId: null,
    sortOrder: 0,
    system: false,
    capabilities: { write: true, manage: true },
    updatedAt: settings.updatedAt,
  }) satisfies Category;

const groupCurrency: Currency = {
  ...group,
  code: 'GRP',
  name: 'Group coin',
  precision: 1,
  isCustom: true,
  capabilities: caps.editor,
  updatedAt: settings.updatedAt,
};

const groupOwner: Owner = {
  ...group,
  name: 'Flat',
  relation: 'member',
  role: 'editor',
  capabilities: caps.editor,
};

const personal = account('00000000-0000-4000-8000-000000000001', 'Main');
const flat = groupAccount('00000000-0000-4000-8000-0000000000f1', 'Flat cash', 'editor');
const readOnly = groupAccount('00000000-0000-4000-8000-0000000000f2', 'Flat savings', 'viewer');

const seedGroups = (client: QueryClient) => {
  client.setQueryData(keys.accounts, [personal, flat, readOnly]);
  client.setQueryData(keys.owners, [...owners, groupOwner]);
  client.setQueryData(keys.currencies, [...currencies, groupCurrency]);
  client.setQueryData(keys.categories, [
    category('c1', 'Mine', { ownerType: 'user', ownerId: 'u1' }),
    category('c2', 'Shared groceries', group),
  ]);
};

beforeEach(() => {
  put.mockReset().mockResolvedValue({ data: {}, response: { ok: true } });
  post.mockReset();
});

describe('transaction form with groups', () => {
  it('lists only accounts you can write to', () => {
    renderApp(<TransactionForm onDone={() => undefined} />, seedGroups);
    const options = within(screen.getByLabelText('Account')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['', 'Main', 'Flat cash']);
  });

  it("offers only the chosen account owner's categories and currencies", async () => {
    const user = userEvent.setup();
    renderApp(<TransactionForm onDone={() => undefined} />, seedGroups);
    const names = () =>
      within(screen.getByLabelText('Category'))
        .getAllByRole('option')
        .map((o) => o.textContent);
    await user.selectOptions(screen.getByLabelText('Account'), 'Main');
    expect(names()).toEqual(['None', 'Mine']);
    expect(screen.queryByRole('option', { name: /GRP/ })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Account'), 'Flat cash');
    expect(names()).toEqual(['None', 'Shared groceries']);
    expect(screen.getByRole('option', { name: /GRP/ })).toBeInTheDocument();
  });
});

describe('account sheet with groups', () => {
  it('creates the account for the chosen owner', async () => {
    const user = userEvent.setup();
    renderApp(<AccountSheet open onOpenChange={() => undefined} account={null} />, seedGroups);
    await user.selectOptions(screen.getByLabelText('Owner'), 'Flat');
    await user.type(screen.getByLabelText('Name'), 'Pot');
    await user.selectOptions(screen.getByLabelText('Type'), 'Cash');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![1].body).toMatchObject({
      ownerType: 'group',
      ownerId: 'g1',
      name: 'Pot',
    });
  });

  it('hides the owner picker when you only own your own data', () => {
    renderApp(<AccountSheet open onOpenChange={() => undefined} account={null} />);
    expect(screen.queryByLabelText('Owner')).not.toBeInTheDocument();
  });
});

describe('group detail', () => {
  const detail = (role: Group['role']) => (client: QueryClient) => {
    const g: Group = {
      id: 'g1',
      name: 'Flat',
      role,
      createdBy: 'u1',
      createdAt: settings.updatedAt,
      updatedAt: settings.updatedAt,
    };
    client.setQueryData(keys.group('g1'), g);
    client.setQueryData(keys.groupMembers('g1'), [
      { userId: 'u1', username: 'alice', name: 'Alice', role: 'admin' },
      { userId: 'u2', username: 'bob', name: 'Bob', role: 'editor' },
    ]);
    client.setQueryData(keys.groupInvites('g1'), []);
  };

  it('lets the administrator manage members, invites and deletion', () => {
    renderApp(<GroupDetail id="g1" />, detail('admin'));
    expect(screen.getByLabelText('Role of Bob')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Bob' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create invite' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete group' })).toBeInTheDocument();
  });

  it('defaults new members and invites to the editor role with a 24 hour validity', () => {
    renderApp(<GroupDetail id="g1" />, detail('admin'));
    // Bob's role select, the add-member select and the invite select.
    expect(screen.getAllByDisplayValue('Editor')).toHaveLength(3);
    expect(screen.getByDisplayValue('24 hours')).toBeInTheDocument();
  });

  it('asks for confirmation before deleting the group', async () => {
    const user = userEvent.setup();
    del.mockReset().mockResolvedValue({ data: {}, response: { ok: true } });
    renderApp(<GroupDetail id="g1" />, detail('admin'));
    await user.click(screen.getByRole('button', { name: 'Delete group' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(del).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete group' }));
    expect(screen.getByText('Are you sure?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('shows members only, and a leave button, to everyone else', () => {
    renderApp(<GroupDetail id="g1" />, detail('editor'));
    expect(screen.queryByLabelText('Role of Bob')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create invite' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete group' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave group' })).toBeInTheDocument();
  });
});
