import { describe, expect, it } from 'vitest';
import { fakeDb } from './fake-db.test-helper.js';
import { eraseIdempotencyKeys, pgIdempotencyStore, userIdOfScopedKey } from './idempotency.js';

const UID = '01JTESTSTVDENTA00000000000';
const record = { status: 'in_progress' as const, bodyHash: 'a'.repeat(64), expiresAt: 2_000 };

describe('pgIdempotencyStore', () => {
  it('claims a free or expired key as system work and records the caller', async () => {
    const { db, calls } = fakeDb((text) => (text.startsWith('insert') ? [{ scoped_key: 'k' }] : []));
    expect(await pgIdempotencyStore(db, 'profile').claim(`${UID}#k1`, record, 1_000)).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.actor).toEqual({ kind: 'system' });
    expect(calls[0]?.text).toContain('"profile".idempotency_keys');
    expect(calls[0]?.values).toEqual([`${UID}#k1`, 'in_progress', 'a'.repeat(64), null, 2_000, 1_000, UID]);
  });

  it('returns the live record when the key is taken', async () => {
    const { db } = fakeDb((text) =>
      text.startsWith('insert') ? [] : [{ status: 'completed', body_hash: 'b'.repeat(64), result: { status: 202 }, expires_ms: '5000' }],
    );
    expect(await pgIdempotencyStore(db, 'profile').claim('admin#k', record, 1_000)).toEqual({
      status: 'completed',
      bodyHash: 'b'.repeat(64),
      expiresAt: 5_000,
      result: { status: 202 },
    });
  });

  it('completes and releases only through the module table', async () => {
    const { db, calls } = fakeDb();
    const store = pgIdempotencyStore(db, 'content');
    await store.complete('s#k', { status: 200, body: {} }, 9_000);
    await store.release('s#k');
    expect(calls.map((c) => c.text.split(' ')[0])).toEqual(['update', 'delete']);
    expect(calls[1]?.text).toContain("status = 'in_progress'");
  });

  it('propagates a database failure', async () => {
    const { db } = fakeDb(() => new Error('timeout'));
    await expect(pgIdempotencyStore(db, 'profile').claim('s#k', record, 0)).rejects.toThrow('timeout');
  });
});

describe('user scoping', () => {
  it('reads the qmathUserId from a student scope only', () => {
    expect(userIdOfScopedKey(`${UID}#key`)).toBe(UID);
    expect(userIdOfScopedKey('admin:01J#key')).toBeNull();
    expect(userIdOfScopedKey('nokey')).toBeNull();
  });

  it('erases a user\'s stored responses', async () => {
    const { db, calls } = fakeDb(() => [{ n: 2 }]);
    expect(await db.run({ kind: 'system' }, (tx) => eraseIdempotencyKeys(tx, 'exams', UID))).toBe(2);
    expect(calls[0]?.text).toContain('"exams".idempotency_keys where user_id = $1');
  });
});
