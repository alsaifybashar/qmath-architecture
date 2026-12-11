import { describe, expect, it } from 'vitest';
import { CONSUMER_TOKEN_MAX_SKEW_SEC, signConsumerToken, verifyConsumerToken } from '../src/token.js';

const NOW = 1_796_000_000;
const secrets = { current: 'current-secret-for-tests', previous: 'previous-secret-for-tests' };

describe('consumer token', () => {
  it('has the format platform.trigger_consumers() sends', () => {
    expect(`Bearer ${signConsumerToken('exams', secrets.current, NOW)}`).toMatch(/^Bearer v1\.[0-9]+\.[0-9a-f]{64}$/);
  });

  it('matches the HMAC pgcrypto computes in platform.trigger_consumers()', () => {
    // select encode(extensions.hmac('exams.1796000000', 'current-secret-for-tests', 'sha256'), 'hex')
    expect(signConsumerToken('exams', secrets.current, NOW)).toBe(
      'v1.1796000000.3fc2246745a002a6b578f0eebde26fd0c49474c7b1a7290952839c1d3631fc63',
    );
  });

  it('accepts the current and the previous secret within the window', () => {
    expect(verifyConsumerToken(`Bearer ${signConsumerToken('exams', secrets.current, NOW)}`, 'exams', secrets, NOW)).toBe(true);
    expect(verifyConsumerToken(`Bearer ${signConsumerToken('exams', secrets.previous, NOW - 30)}`, 'exams', secrets, NOW)).toBe(true);
    expect(
      verifyConsumerToken(`Bearer ${signConsumerToken('exams', secrets.current, NOW + CONSUMER_TOKEN_MAX_SKEW_SEC)}`, 'exams', secrets, NOW),
    ).toBe(true);
  });

  it('never accepts a token signed with an empty secret', () => {
    const forged = `Bearer ${signConsumerToken('billing', '', NOW)}`;
    expect(verifyConsumerToken(forged, 'billing', { current: secrets.current, previous: '' }, NOW)).toBe(false);
    expect(verifyConsumerToken(forged, 'billing', { current: '' }, NOW)).toBe(false);
    expect(verifyConsumerToken(`Bearer ${signConsumerToken('billing', secrets.current, NOW)}`, 'billing', { current: secrets.current, previous: '' }, NOW)).toBe(true);
  });

  it('rejects expired, future, other-module, unknown-secret and malformed tokens', () => {
    const late = NOW + CONSUMER_TOKEN_MAX_SKEW_SEC + 1;
    expect(verifyConsumerToken(`Bearer ${signConsumerToken('exams', secrets.current, NOW)}`, 'exams', secrets, late)).toBe(false);
    expect(verifyConsumerToken(`Bearer ${signConsumerToken('exams', secrets.current, late)}`, 'exams', secrets, NOW)).toBe(false);
    expect(verifyConsumerToken(`Bearer ${signConsumerToken('exams', secrets.current, NOW)}`, 'tutor', secrets, NOW)).toBe(false);
    expect(verifyConsumerToken(`Bearer ${signConsumerToken('exams', 'other', NOW)}`, 'exams', secrets, NOW)).toBe(false);
    expect(verifyConsumerToken(`Bearer ${signConsumerToken('exams', secrets.previous, NOW)}`, 'exams', { current: secrets.current }, NOW)).toBe(false);
    for (const bad of [undefined, null, '', 'Bearer current-secret-for-tests', signConsumerToken('exams', secrets.current, NOW), `Bearer v2.${NOW}.${'a'.repeat(64)}`, `Bearer v1.${NOW}.${'A'.repeat(64)}`]) {
      expect(verifyConsumerToken(bad, 'exams', secrets, NOW)).toBe(false);
    }
  });
});
