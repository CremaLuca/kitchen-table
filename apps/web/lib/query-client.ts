import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from './api';
import { notify } from './toast';

const PUBLIC_PREFIXES = ['/login', '/invite', '/reset'];

export function makeQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: (e) => handle(client, e) }),
    mutationCache: new MutationCache({ onError: (e) => handle(client, e) }),
    defaultOptions: {
      // Offline, reads try once (the service worker may answer from its cache) and writes run so the
      // form can queue them on the device instead of waiting for the connection.
      mutations: { networkMode: 'always' },
      queries: {
        networkMode: 'offlineFirst',
        staleTime: 30_000,
        // Client errors will not change on retry.
        retry: (count, e) => !(e instanceof ApiError && e.status < 500) && count < 2,
      },
    },
  });
  return client;
}

function handle(client: QueryClient, error: unknown): void {
  if (!(error instanceof ApiError)) return;
  if (error.status === 401) {
    const path = window.location.pathname;
    if (!PUBLIC_PREFIXES.some((p) => path.startsWith(p))) window.location.assign('/login');
  } else if (error.status === 409) {
    // Every PUT carries the last-read updatedAt: a 409 means someone else changed the row.
    notify('errors.conflict');
    void client.invalidateQueries();
  }
}
