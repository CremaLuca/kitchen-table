const HEX = /^#[0-9a-f]{6}$/i;

export const DEFAULT_THEME_COLOR = '#dc2626';

/** Operator accent from the ACCENT_COLOR env var; invalid values are ignored. */
export const accentColor = (raw: string | undefined = process.env.ACCENT_COLOR): string | null => {
  const v = raw?.trim();
  return v && HEX.test(v) ? v.toLowerCase() : null;
};

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Black or white, whichever has more contrast on `hex`. */
export const foregroundFor = (hex: string): '#000000' | '#ffffff' =>
  luminance(hex) > 0.179 ? '#000000' : '#ffffff';

/** CSS overriding the primary tokens, or null when no valid accent is set. */
export const accentCss = (raw?: string): string | null => {
  const hex = accentColor(raw);
  if (!hex) return null;
  return (
    `:root:root{--primary:${hex};--primary-foreground:${foregroundFor(hex)}}` +
    `:root.dark{--primary:color-mix(in srgb,${hex} 60%,white);--primary-foreground:#0b1120}`
  );
};
