import type { MetadataRoute } from 'next';
import { DEFAULT_THEME_COLOR, accentColor } from '../lib/accent';
import { appName } from '../lib/instance';

export const dynamic = 'force-dynamic';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: appName(),
    short_name: appName(),
    id: '/',
    scope: '/',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: accentColor() ?? DEFAULT_THEME_COLOR,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
