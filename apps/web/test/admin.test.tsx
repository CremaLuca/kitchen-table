import type { QueryClient } from '@tanstack/react-query';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { post, del } = vi.hoisted(() => ({ post: vi.fn(), del: vi.fn() }));
vi.mock('../lib/api', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: { POST: post, DELETE: del },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useParams: () => ({ token: 'abcdefghij' }),
}));

import { AdminView } from '../components/admin/admin-view';
import { keys } from '../lib/queries';
import { renderApp, settings } from './render';

const user = (id: string, username: string, isAdmin = false) => ({
  id,
  username,
  name: username[0]!.toUpperCase() + username.slice(1),
  email: `${username}@x.test`,
  isAdmin,
  createdAt: settings.updatedAt,
});

const seed = (client: QueryClient) => {
  client.setQueryData(keys.me, user('u1', 'admin', true));
  client.setQueryData(keys.adminUsers, [user('u1', 'admin', true), user('u2', 'bob')]);
  client.setQueryData(keys.adminInvites, []);
  client.setQueryData(keys.adminDefaults, settings);
};

beforeEach(() => {
  post.mockReset();
  del.mockReset();
});

describe('admin users', () => {
  it('creates a one-time password-reset link', async () => {
    const u = userEvent.setup();
    post.mockResolvedValue({
      data: { name: 'Bob', username: 'bob', url: 'http://x/reset/tok' },
      response: { ok: true },
    });
    renderApp(<AdminView />, seed);
    await u.click(screen.getByRole('button', { name: 'Reset password of Bob' }));
    expect(post.mock.calls[0]![0]).toBe('/api/v1/admin/users/{id}/password-reset');
    expect(post.mock.calls[0]![1].params).toEqual({ path: { id: 'u2' } });
    expect(await screen.findByText('http://x/reset/tok')).toBeInTheDocument();
  });

  it('asks before deleting and never offers it for yourself', async () => {
    const u = userEvent.setup();
    del.mockResolvedValue({ response: { ok: true } });
    renderApp(<AdminView />, seed);
    expect(screen.queryByRole('button', { name: 'Delete Admin' })).not.toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Delete Bob' }));
    expect(del).not.toHaveBeenCalled();
    await u.click(screen.getByRole('button', { name: 'Confirm delete' }));
    expect(del.mock.calls[0]![1].params).toEqual({ path: { id: 'u2' } });
  });

  it("shows the server's reason when a user cannot be deleted", async () => {
    const u = userEvent.setup();
    del.mockResolvedValue({
      error: { code: 'user_administers_groups', message: 'The user administers the group "Crew"' },
      response: { ok: false, status: 409, statusText: 'Conflict' },
    });
    renderApp(<AdminView />, seed);
    await u.click(screen.getByRole('button', { name: 'Delete Bob' }));
    await u.click(screen.getByRole('button', { name: 'Confirm delete' }));
    expect(await screen.findByText('The user administers the group "Crew"')).toBeInTheDocument();
  });
});

describe('admin invites', () => {
  it('can bind an invite to an email address', async () => {
    const u = userEvent.setup();
    post.mockResolvedValue({
      data: { id: 'i1', email: 'new@x.test', url: 'http://x/invite/t', expiresAt: '', createdAt: '' },
      response: { ok: true },
    });
    renderApp(<AdminView />, seed);
    await u.type(screen.getByLabelText(/Email \(optional/), 'new@x.test');
    await u.click(screen.getByRole('button', { name: 'Create invite' }));
    expect(post.mock.calls[0]![1].body).toEqual({ expiresInHours: 72, email: 'new@x.test' });
  });
});
