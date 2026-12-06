import { describe, expect, it } from 'vitest';
import { matchesSecret } from '../src/index.js';

const CURRENT = 'c'.repeat(43);
const PREVIOUS = 'p'.repeat(43);

describe('matchesSecret', () => {
  it('accepts the current secret', () => {
    expect(matchesSecret(CURRENT, { current: CURRENT, previous: PREVIOUS })).toBe(true);
  });

  it('accepts the previous secret during rotation', () => {
    expect(matchesSecret(PREVIOUS, { current: CURRENT, previous: PREVIOUS })).toBe(true);
  });

  it('rejects any other value', () => {
    expect(matchesSecret('x'.repeat(43), { current: CURRENT, previous: PREVIOUS })).toBe(false);
    expect(matchesSecret(CURRENT.slice(0, -1), { current: CURRENT })).toBe(false);
    expect(matchesSecret(`${CURRENT}x`, { current: CURRENT })).toBe(false);
  });

  it('rejects the previous secret once it is gone', () => {
    expect(matchesSecret(PREVIOUS, { current: CURRENT })).toBe(false);
  });

  it('rejects a missing or empty value, even against an empty secret', () => {
    expect(matchesSecret(undefined, { current: CURRENT })).toBe(false);
    expect(matchesSecret('', { current: '' })).toBe(false);
  });
});
