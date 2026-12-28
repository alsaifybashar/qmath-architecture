import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, THEMES, parseTheme } from './theme';

describe('parseTheme', () => {
  it.each(THEMES)('keeps %s', (theme) => {
    expect(parseTheme(theme)).toBe(theme);
  });

  it.each([undefined, '', 'Dark', 'blue', 'light; path=/'])('falls back to the default for %j', (value) => {
    expect(parseTheme(value)).toBe(DEFAULT_THEME);
  });
});
