import { expect } from 'vitest';
import { ProblemError } from '@qmath/shared-lambda';
import type { Claims } from '../src/index.js';

export const USER_ID = '01JFZ6Q8X3M4N5P6R7S8T9V0WX';

export function studentClaims(overrides: Record<string, unknown> = {}): Claims {
  return {
    token_use: 'access',
    sub: '9b2f6a1e-0000-4000-8000-000000000001',
    'qm:uid': USER_ID,
    'qm:tenant': 'b2c',
    'qm:tier': 'premium',
    'qm:roles': '[student]',
    scope: 'qmath.api/profile.read qmath.api/profile.write',
    auth_time: 1_800_000_000,
    ...overrides,
  };
}

export function adminClaims(overrides: Record<string, unknown> = {}): Claims {
  return {
    token_use: 'access',
    username: 'admin-user-1',
    'cognito:groups': '[admin-support cms-editor]',
    auth_time: 1_800_000_000,
    ...overrides,
  };
}

export function problemOf(fn: () => unknown): ProblemError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ProblemError);
    return error as ProblemError;
  }
  throw new Error('expected the call to throw');
}
