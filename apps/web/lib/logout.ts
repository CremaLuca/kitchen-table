import { api, unwrap } from './api';
import { clearOfflineData } from './offline';

export async function logout(): Promise<string | null> {
  const result = await unwrap(api.POST('/api/v1/auth/provider-logout'));
  await clearOfflineData();
  return result.url;
}
