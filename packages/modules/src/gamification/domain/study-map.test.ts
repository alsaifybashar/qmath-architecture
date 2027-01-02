import { describe, expect, it } from 'vitest';
import { campusOf } from './campus.js';
import { blur, parseSharing } from './presence.js';

describe('blur', () => {
  it.each([[0, 0], [9, 0], [10, 10], [14, 10], [15, 15], [64, 60]])('%i is told as %i', (count, told) => expect(blur(count)).toBe(told));
});

describe('campusOf', () => {
  it.each([
    ['130.236.0.1', 'liu'],
    ['130.236.255.255', 'liu'],
    ['::ffff:130.236.1.2', 'liu'],
    ['130.237.63.255', 'kth'],
    ['130.237.64.0', undefined],
    ['130.235.255.255', undefined],
    ['2001:db8::1', undefined],
    ['not an address', undefined],
    ['', undefined],
    [undefined, undefined],
  ])('%s is %s', (ip, campus) => expect(campusOf(ip)).toBe(campus));
});

it.each(['', '\u0000', ' 1', 'x'.repeat(33)])('refuses a policy version the database cannot keep as proof: %j', (policyVersion) => {
  expect(() => parseSharing({ share: true, policyVersion })).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
});
