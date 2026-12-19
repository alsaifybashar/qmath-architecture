import { describe, expect, it } from 'vitest';
import { createModuleDb } from './db.js';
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

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Deletes its own rows afterwards.
const url = process.env['QMATH_TEST_DATABASE_URL'];

describe.skipIf(url === undefined)('pgIdempotencyStore.claim against Postgres as qm_profile', () => {
  it('takes over only an expired in-progress claim, never a live claim or a completed key inside its TTL', async () => {
    const db = createModuleDb('profile', { connectionString: url ?? '' });
    const store = pgIdempotencyStore(db, 'profile');
    const prefix = `${UID}#it-lease-${Date.now()}`;
    const [expired, live, done] = ['expired', 'live', 'done'].map((k) => `${prefix}-${k}`) as [string, string, string];
    const t = Date.now();
    const [a, b] = ['a'.repeat(64), 'b'.repeat(64)];
    const claiming = (bodyHash: string, expiresAt: number) => ({ status: 'in_progress' as const, bodyHash, expiresAt });
    const bodyHashOf = async (key: string) =>
      (await db.run({ kind: 'system' }, (tx) => tx.query<{ body_hash: string }>('select body_hash from profile.idempotency_keys where scoped_key = $1', [key]))).rows[0]?.body_hash;
    try {
      for (const [key, expiresAt] of [[expired, t - 1_000], [live, t + 60_000], [done, t + 60_000]] as const) {
        expect(await store.claim(key, claiming(a, expiresAt), t - 2_000)).toBeUndefined();
      }
      await store.complete(done, { status: 201, body: { id: 'x' } }, t + 86_400_000);

      expect(await store.claim(expired, claiming(b, t + 600_000), t)).toBeUndefined();
      expect(await bodyHashOf(expired)).toBe(b);

      expect(await store.claim(live, claiming(b, t + 600_000), t)).toMatchObject({ status: 'in_progress', bodyHash: a });
      expect(await bodyHashOf(live)).toBe(a);

      expect(await store.claim(done, claiming(b, t + 1_300_000), t + 700_000)).toMatchObject({
        status: 'completed',
        bodyHash: a,
        result: { status: 201, body: { id: 'x' } },
      });
      expect(await bodyHashOf(done)).toBe(a);
    } finally {
      await db.run({ kind: 'system' }, (tx) => tx.query('delete from profile.idempotency_keys where scoped_key like $1', [`${prefix}%`]));
      await db.end();
    }
  }, 60_000);
});
