import { describe, expect, it } from 'vitest';
import { accentColor, accentCss, foregroundFor } from '../lib/accent';

describe('accent', () => {
  it('accepts #rrggbb only', () => {
    expect(accentColor('#1D4ED8')).toBe('#1d4ed8');
    expect(accentColor(' #1d4ed8 ')).toBe('#1d4ed8');
    for (const bad of [undefined, '', 'red', '#fff', '1d4ed8', '#1d4ed8;}body{x:y', '#gggggg']) {
      expect(accentColor(bad)).toBeNull();
    }
  });

  it('picks a readable foreground', () => {
    expect(foregroundFor('#ffff00')).toBe('#000000');
    expect(foregroundFor('#1e3a8a')).toBe('#ffffff');
  });

  it('builds light and dark overrides, or nothing', () => {
    const css = accentCss('#1e3a8a')!;
    expect(css).toContain('--primary:#1e3a8a');
    expect(css).toContain('--primary-foreground:#ffffff');
    expect(css).toContain(':root.dark{--primary:color-mix(in srgb,#1e3a8a 60%,white)');
    expect(accentCss('nope')).toBeNull();
  });
});
