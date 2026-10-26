import { describe, expect, it } from 'vitest';
import { contrastRatio, lowContrastThemes } from '../lib/contrast';

describe('contrast', () => {
  it('computes the WCAG ratio', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });

  it('flags colors that are hard to read in a theme', () => {
    expect(lowContrastThemes('#ffff00')).toEqual(['light']);
    expect(lowContrastThemes('#0b1120')).toEqual(['dark']);
    expect(lowContrastThemes('#808080')).toEqual([]);
  });

  it('accepts the default earning and expense colors', () => {
    expect(lowContrastThemes('#16a34a')).toEqual([]);
    expect(lowContrastThemes('#dc2626')).toEqual([]);
  });
});
