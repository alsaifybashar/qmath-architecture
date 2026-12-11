import { expect } from 'vitest';
import { ProblemError } from '@qmath/server';
import type { Claims } from '../src/index.js';

export const USER_ID = '01JFZ6Q8X3M4N5P6R7S8T9V0WX';
export const NOW_SEC = 1_800_000_000;

/** Claims as Supabase issues them after the qm:uid hook (synthetic values). */
export function studentClaims(overrides: Record<string, unknown> = {}): Claims {
  return {
    sub: '9b2f6a1e-0000-4000-8000-000000000001',
    aud: 'authenticated',
    role: 'authenticated',
    aal: 'aal1',
    amr: [{ method: 'password', timestamp: NOW_SEC - 60 }],
    'qm:uid': USER_ID,
    'qm:tenant': 'b2c',
    'qm:tier': 'free',
    'qm:roles': ['student'],
    ...overrides,
  };
}

export function adminClaims(overrides: Record<string, unknown> = {}): Claims {
  return studentClaims({
    aal: 'aal2',
    amr: [
      { method: 'password', timestamp: NOW_SEC - 3600 },
      { method: 'totp', timestamp: NOW_SEC - 120 },
    ],
    ...overrides,
  });
}

export async function problemOf(fn: () => unknown): Promise<ProblemError> {
  try {
    await fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ProblemError);
    return error as ProblemError;
  }
  throw new Error('expected the call to throw');
}
