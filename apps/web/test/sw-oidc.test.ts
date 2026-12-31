import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

describe('service worker OIDC sessions', () => {
  it('clears cached user data on OIDC callback and provider logout', async () => {
    let onFetch:
      | ((event: {
          request: { url: string; method: string };
          respondWith: (response: Promise<unknown>) => void;
        }) => void)
      | undefined;
    const remove = vi.fn().mockResolvedValue(true);
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const self = {
      location: { origin: 'https://table.example' },
      addEventListener: (name: string, handler: typeof onFetch) => {
        if (name === 'fetch') onFetch = handler;
      },
    };
    runInNewContext(readFileSync('apps/web/public/sw.js', 'utf8'), {
      self,
      caches: { delete: remove },
      fetch,
      URL,
    });

    for (const [path, method] of [
      ['/api/auth/callback/keycloak', 'GET'],
      ['/api/v1/auth/provider-logout', 'POST'],
    ]) {
      let response: Promise<unknown> | undefined;
      onFetch!({
        request: { url: `https://table.example${path}`, method: method! },
        respondWith: (value) => {
          response = value;
        },
      });
      await response;
    }
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledWith('kt-data-v2');
  });
});
