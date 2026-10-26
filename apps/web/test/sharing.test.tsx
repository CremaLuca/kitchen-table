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

import { OwnerFilterSelect } from '../components/owner-filter-select';
import { SharingSection } from '../components/settings/sharing';
import { useOwnerFilter } from '../lib/owner-filter-context';
import { OwnerFilterProvider } from '../lib/owner-filter';
import { keys } from '../lib/queries';
import type { Owner } from '../lib/types';
import { account, owners, renderApp, settings } from './render';

const ok = (data: unknown) => ({ data, response: { ok: true } });
const noCaps = { write: false, manage: false };

const flat: Owner = {
  ownerType: 'group',
  ownerId: 'g1',
  name: 'Flat',
  relation: 'member',
  role: 'viewer',
  capabilities: noCaps,
};
const carol: Owner = {
  ownerType: 'user',
  ownerId: 'u3',
  name: 'Carol',
  relation: 'shared',
  role: null,
  capabilities: noCaps,
};

const seedOwners = (client: QueryClient) =>
  client.setQueryData(keys.owners, [...owners, flat, carol]);

function Probe() {
  const { param } = useOwnerFilter();
  return <output aria-label="param">{param ?? 'all'}</output>;
}

const renderFilter = () =>
  renderApp(
    <OwnerFilterProvider userId="u1">
      <OwnerFilterSelect />
      <Probe />
    </OwnerFilterProvider>,
    seedOwners,
  );

beforeEach(() => {
  localStorage.clear();
  put.mockReset();
  post.mockReset();
  del.mockReset();
});

describe('owner filter', () => {
  it('is hidden when you only see your own data', () => {
    renderApp(
      <OwnerFilterProvider userId="u1">
        <OwnerFilterSelect />
      </OwnerFilterProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Whose data to show' })).not.toBeInTheDocument();
  });

  it('starts with everything and narrows without ever being empty', async () => {
    const user = userEvent.setup();
    renderFilter();
    expect(await screen.findByLabelText('param')).toHaveTextContent('all');

    await user.click(screen.getByRole('button', { name: 'Whose data to show' }));
    const items = screen.getAllByRole('menuitemcheckbox');
    expect(items.map((i) => i.textContent)).toEqual(['Me', 'Flat', 'Carolshared with you']);
    expect(items.every((i) => i.getAttribute('aria-checked') === 'true')).toBe(true);

    await user.click(within(screen.getByRole('menu')).getByText('Flat'));
    expect(screen.getByLabelText('param')).toHaveTextContent('user:u1,user:u3');
    expect(JSON.parse(localStorage.getItem('kt.owners.u1')!)).toEqual(['user:u1', 'user:u3']);

    await user.click(within(screen.getByRole('menu')).getByText('Carol'));
    expect(screen.getByLabelText('param')).toHaveTextContent('user:u1');
    // The last one stays.
    await user.click(within(screen.getByRole('menu')).getByText('Me'));
    expect(screen.getByLabelText('param')).toHaveTextContent('user:u1');

    await user.click(within(screen.getByRole('menu')).getByText('Flat'));
    await user.click(within(screen.getByRole('menu')).getByText('Carol'));
    expect(screen.getByLabelText('param')).toHaveTextContent('all');
    expect(localStorage.getItem('kt.owners.u1')).toBeNull();
  });

  it('remembers the choice and forgets owners that went away', async () => {
    localStorage.setItem('kt.owners.u1', JSON.stringify(['user:u1', 'group:gone']));
    renderFilter();
    expect(await screen.findByLabelText('param')).toHaveTextContent('user:u1');
  });
});

describe('sharing settings', () => {
  const own = account('00000000-0000-4000-8000-000000000001', 'Main');
  const seed = (client: QueryClient) => {
    client.setQueryData(keys.me, {
      id: 'u1',
      username: 'alice',
      name: 'Alice',
      email: 'a@x.test',
      isAdmin: false,
      createdAt: settings.updatedAt,
    });
    client.setQueryData(keys.accounts, [
      own,
      account('00000000-0000-4000-8000-000000000002', 'Wallet'),
    ]);
    client.setQueryData(keys.shares, [
      {
        userId: 'u2',
        username: 'bob',
        name: 'Bob',
        accountIds: [own.id],
        createdAt: settings.updatedAt,
        updatedAt: settings.updatedAt,
      },
    ]);
  };

  it('lists who you share what with', () => {
    renderApp(<SharingSection />, seed);
    const row = screen.getByText('Bob').closest('li')!;
    expect(within(row).getByText('Main')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop sharing with Bob' })).toBeInTheDocument();
  });

  it('looks the user up and shares all accounts', async () => {
    const user = userEvent.setup();
    post.mockResolvedValue(ok({ id: 'u9', username: 'dave', name: 'Dave' }));
    put.mockResolvedValue(ok({}));
    renderApp(<SharingSection />, seed);
    await user.type(screen.getByLabelText('Username or email of the user'), 'dave');
    await user.click(screen.getByRole('button', { name: 'Share' }));
    expect(post.mock.calls[0]![1].body).toEqual({ query: 'dave' });
    expect(put).toHaveBeenCalledWith('/api/v1/shares/{recipientId}', {
      params: { path: { recipientId: 'u9' } },
      body: { accountIds: null },
    });
  });

  it('shares only the ticked accounts and needs at least one', async () => {
    const user = userEvent.setup();
    post.mockResolvedValue(ok({ id: 'u9', username: 'dave', name: 'Dave' }));
    put.mockResolvedValue(ok({}));
    renderApp(<SharingSection />, seed);
    await user.type(screen.getByLabelText('Username or email of the user'), 'dave');
    await user.click(screen.getByRole('radio', { name: 'Only some accounts' }));
    expect(screen.getByRole('button', { name: 'Share' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Wallet' }));
    await user.click(screen.getByRole('button', { name: 'Share' }));
    expect(put.mock.calls[0]![1].body).toEqual({
      accountIds: ['00000000-0000-4000-8000-000000000002'],
    });
  });

  it('changes and stops an existing share', async () => {
    const user = userEvent.setup();
    put.mockResolvedValue(ok({}));
    del.mockResolvedValue({ response: { ok: true } });
    renderApp(<SharingSection />, seed);
    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByText('Changing what Bob can see')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'All accounts, including future ones' }));
    await user.click(screen.getByRole('button', { name: 'Share' }));
    expect(put.mock.calls[0]![1]).toMatchObject({
      params: { path: { recipientId: 'u2' } },
      body: { accountIds: null },
    });
    expect(post).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Stop sharing with Bob' }));
    expect(del.mock.calls[0]![1]).toEqual({ params: { path: { recipientId: 'u2' } } });
  });
});
