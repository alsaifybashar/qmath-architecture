import { expect, it, vi } from 'vitest';
import { studentId } from './student-id';

const token = vi.hoisted(() => vi.fn<() => Promise<string | undefined>>());
vi.mock('@qmath/authz', async (importOriginal) => ({ ...(await importOriginal<object>()), createSessionClient: () => ({}), sessionAccessToken: token }));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [] }) }));

it('reads the student from the session, and nobody without one', async () => {
  const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  token.mockResolvedValue(jwt({ sub: 'auth-id', 'qm:uid': 'U' }));
  expect(await studentId()).toBe('U');
  for (const other of [jwt({ sub: 'auth-id' }), 'broken', undefined]) {
    token.mockResolvedValue(other);
    expect(await studentId()).toBeUndefined();
  }
  token.mockRejectedValue(new Error('no config'));
  expect(await studentId()).toBeUndefined();
});
