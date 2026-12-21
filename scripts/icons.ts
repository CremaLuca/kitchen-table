// Regenerates the PWA icons in apps/web/public/icons: `pnpm tsx scripts/icons.ts`.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/web/public/icons');
const CART = '#0f172a';
const HEART = '#dc2626';

// White disc on a transparent square. The cart (with the heart) is scaled so its farthest point sits at 90%
// of the disc radius; the heart is drawn first so the white basket hides its lower half.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <circle cx="256" cy="256" r="256" fill="#ffffff"/>
  <g transform="translate(256 256) scale(1.12) translate(-257 -251.5)">
    <path transform="translate(161.4 56.5) scale(10.8)" fill="${HEART}" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
    <path d="M100 140H158L208 330H380" fill="none" stroke="${CART}" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M168 188H414L384 290H196Z" fill="#ffffff" stroke="${CART}" stroke-width="24" stroke-linejoin="round"/>
    <circle cx="226" cy="388" r="26" fill="${CART}"/>
    <circle cx="362" cy="388" r="26" fill="${CART}"/>
  </g>
</svg>`;

mkdirSync(out, { recursive: true });
for (const size of [192, 512]) {
  await sharp(Buffer.from(svg))
    .resize(size, size)
    .png()
    .toFile(resolve(out, `icon-${size}.png`));
}
