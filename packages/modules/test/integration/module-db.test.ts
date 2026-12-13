import { afterAll, describe, expect, it } from 'vitest';
import { createIdempotencyRunner, parseMaintenanceValue } from '@qmath/server';
import { createModuleDb } from '../../src/db.js';
import { pgIdempotencyStore } from '../../src/idempotency.js';
import { applyConfigDeployed, maintenanceSource } from '../../src/maintenance.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
const url = process.env['QMATH_TEST_DATABASE_URL'];

describe.skipIf(url === undefined)('module database against Postgres', () => {
  const db = createModuleDb('profile', { connectionString: url ?? '' });
  const scope = `it-${Date.now()}`;
  afterAll(() => db.end());

  it('runs as the module role and sees nothing without claims or the system flag', async () => {
    const role = await db.run({ kind: 'system' }, (tx) => tx.query<{ r: string }>('select current_user as r'));
    expect(role.rows[0]?.r).toBe('qm_profile');
    const student = await db.run({ kind: 'student', claims: { 'qm:uid': '01JTESTSTVDENTA00000000000' } }, (tx) =>
      tx.query<{ n: number }>('select count(*)::int as n from profile.idempotency_keys'),
    );
    expect(student.rows[0]?.n).toBe(0);
  });

  it('replays a stored response and rejects a reused key with another body', async () => {
    const run = createIdempotencyRunner({ store: pgIdempotencyStore(db, 'profile') });
    let calls = 0;
    const handler = async () => ({ status: 202, body: { n: ++calls } });
    const first = await run({ scope, key: '01JTESTKEY0000000000000000', bodyHash: 'a'.repeat(64) }, handler);
    const again = await run({ scope, key: '01JTESTKEY0000000000000000', bodyHash: 'a'.repeat(64) }, handler);
    expect(again).toEqual(first);
    expect(calls).toBe(1);
    await expect(run({ scope, key: '01JTESTKEY0000000000000000', bodyHash: 'b'.repeat(64) }, handler)).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  });
});

describe.skipIf(url === undefined)('maintenance copy against Postgres', () => {
  const db = createModuleDb('profile', { connectionString: url ?? '' });
  afterAll(() => db.end());

  it('applies config.deployed with a time guard and serves it to the maintenance checker', async () => {
    const source = maintenanceSource(db, 'profile');
    const on = { version: 'it-2', modulesInMaintenance: ['profile'] };
    const off = { version: 'it-1', modulesInMaintenance: [] };
    try {
      await db.run({ kind: 'system' }, (tx) => applyConfigDeployed(tx, 'profile', on, '2099-01-01T00:00:02Z'));
      await db.run({ kind: 'system' }, (tx) => applyConfigDeployed(tx, 'profile', off, '2099-01-01T00:00:01Z'));
      expect(await source('profile')).toEqual({ enabled: true, until: null });
      expect(parseMaintenanceValue(await source('profile')).enabled).toBe(true);
    } finally {
      await db.run({ kind: 'system' }, (tx) => tx.query('delete from profile.maintenance_state'));
    }
  });
});
