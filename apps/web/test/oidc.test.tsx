import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { get, post, clear } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), clear: vi.fn() }));
vi.mock('../lib/api', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  api: { GET: get, POST: post },
}));
vi.mock('../lib/offline', () => ({ clearOfflineData: clear }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import LoginPage from '../app/login/page';
import { PasswordSection } from '../components/settings/account';
import { logout } from '../lib/logout';
import { renderApp } from './render';

afterEach(() => {
  get.mockReset();
  post.mockReset();
  clear.mockReset();
  vi.unstubAllGlobals();
});

describe('OIDC sign-in', () => {
  it('displays the configured provider and reports sign-in failures', async () => {
    get.mockResolvedValue({ data: [{ id: 'keycloak', name: 'Keycloak' }], response: { ok: true } });
    const fetch = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal('fetch', fetch);
    renderApp(<LoginPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in with Keycloak' }));
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/sign-in/social',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"provider":"keycloak"'),
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Identity provider sign-in failed');
  });

  it('hides the password form for provider-only users', async () => {
    get.mockResolvedValue({ data: { hasPassword: false }, response: { ok: true } });
    renderApp(<PasswordSection />);
    await vi.waitFor(() => expect(get).toHaveBeenCalledWith('/api/v1/auth/methods'));
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
  });

  it('keeps the password form for users with credentials', async () => {
    get.mockResolvedValue({ data: { hasPassword: true }, response: { ok: true } });
    renderApp(<PasswordSection />);
    expect(await screen.findByLabelText('Current password')).toBeInTheDocument();
  });

  it('clears offline data before returning the provider logout URL', async () => {
    post.mockResolvedValue({ data: { url: 'https://idp.example/logout' }, response: { ok: true } });
    clear.mockResolvedValue(undefined);
    await expect(logout()).resolves.toBe('https://idp.example/logout');
    expect(post).toHaveBeenCalledWith('/api/v1/auth/provider-logout');
    expect(clear).toHaveBeenCalledOnce();
    expect(post.mock.invocationCallOrder[0]).toBeLessThan(clear.mock.invocationCallOrder[0]!);
  });
});
