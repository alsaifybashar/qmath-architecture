import { describe, expect, it } from 'vitest';
import { LOCALES } from './config';
import { getMessages } from './messages';

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([k, v]) => keys(v, prefix === '' ? k : `${prefix}.${k}`));
}

describe('message bundles', () => {
  it('have the same keys in every locale', () => {
    const [first, ...rest] = LOCALES.map((l) => keys(getMessages(l)).sort());
    for (const other of rest) expect(other).toEqual(first);
  });

  it('have no empty strings', () => {
    for (const locale of LOCALES) {
      const flat = JSON.stringify(getMessages(locale));
      expect(flat).not.toContain('""');
    }
  });

  it('differ between English and Swedish for the shell text', () => {
    expect(getMessages('sv').home.heading).not.toBe(getMessages('en').home.heading);
  });
});
