import { expect, it } from 'vitest';
import { hasSessionCookie } from './session-cookie';

it.each([
  [['sb-abc-auth-token'], true],
  [['sb-abc-auth-token.0', 'sb-abc-auth-token.1'], true],
  [['sb-abc-auth-token-code-verifier'], false],
  [['qm-theme'], false],
  [[], false],
])('%j: %s', (names, expected) => {
  expect(hasSessionCookie(names.map((name) => ({ name })))).toBe(expected);
});
