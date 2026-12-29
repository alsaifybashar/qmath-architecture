import { describe, expect, it } from 'vitest';
import { peopleView } from './people-messages';
import { accountTone, word } from './state';

describe('people messages', () => {
  it('has the same keys in both languages', () => {
    expect(Object.keys(peopleView.sv).sort()).toEqual(Object.keys(peopleView.en).sort());
    for (const k of ['states', 'tiers', 'sources'] as const) expect(Object.keys(peopleView.sv[k]).sort()).toEqual(Object.keys(peopleView.en[k]).sort());
  });

  it('shows an unknown enum value as it is, and never reads the prototype', () => {
    expect(word(peopleView.en.states, 'active')).toBe('Active');
    expect(word(peopleView.en.states, 'new_state')).toBe('new_state');
    expect(word(peopleView.en.states, 'constructor')).toBe('constructor');
  });

  it('gives every account state a tone that is not colour alone', () => {
    expect(['active', 'suspended', 'erasure_pending', 'deleted', 'x'].map(accountTone)).toEqual(['good', 'bad', 'warn', 'neutral', 'neutral']);
  });
});
