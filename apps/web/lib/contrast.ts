/** Theme backgrounds from globals.css. */
export const LIGHT_BACKGROUND = '#ffffff';
export const DARK_BACKGROUND = '#0b1120';

/** WCAG minimum for large or bold text; 4.5 cannot hold on a light and a dark theme at once. */
export const MIN_CONTRAST = 3;

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

/** WCAG contrast ratio between two `#rrggbb` colors, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Themes where a text color falls below the AA ratio. */
export function lowContrastThemes(color: string): ('light' | 'dark')[] {
  const themes: ('light' | 'dark')[] = [];
  if (contrastRatio(color, LIGHT_BACKGROUND) < MIN_CONTRAST) themes.push('light');
  if (contrastRatio(color, DARK_BACKGROUND) < MIN_CONTRAST) themes.push('dark');
  return themes;
}
