import { describe, expect, it } from 'vitest';
import { matchesOriginSecret } from '../src/index.js';

const CURRENT = 'c'.repeat(43);
const PREVIOUS = 'p'.repeat(43);

describe('matchesOriginSecret', () => {
  it('accepts the current secret', () => {
    expect(matchesOriginSecret(CURRENT, { current: CURRENT, previous: PREVIOUS })).toBe(true);
  });

  it('accepts the previous secret during rotation', () => {
    expect(matchesOriginSecret(PREVIOUS, { current: CURRENT, previous: PREVIOUS })).toBe(true);
  });

  it('rejects any other value', () => {
    expect(matchesOriginSecret('x'.repeat(43), { current: CURRENT, previous: PREVIOUS })).toBe(false);
    expect(matchesOriginSecret(CURRENT.slice(0, -1), { current: CURRENT })).toBe(false);
    expect(matchesOriginSecret(`${CURRENT}x`, { current: CURRENT })).toBe(false);
  });

  it('rejects the previous secret once it is gone', () => {
    expect(matchesOriginSecret(PREVIOUS, { current: CURRENT })).toBe(false);
  });

  it('rejects a missing or empty header, even against an empty secret', () => {
    expect(matchesOriginSecret(undefined, { current: CURRENT })).toBe(false);
    expect(matchesOriginSecret('', { current: '' })).toBe(false);
  });
});
