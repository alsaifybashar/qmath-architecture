import { describe, expect, it } from 'vitest';
import { createModuleDb, poolSsl } from './db.js';

function fakePool() {
  const queries: [string, unknown[] | undefined][] = [];
  let connects = 0;
  const client = {
    query: async (text: string, values?: unknown[]) => {
      queries.push([text, values]);
      if (text === 'select boom') throw new Error('boom');
      return { rows: [] };
    },
    release: () => undefined,
  };
  const pool = { connect: async () => (connects++, client), end: async () => undefined } as never;
  return { pool, queries, connects: () => connects };
}

describe('createModuleDb', () => {
  it('switches to the module role and sets the student claims in one transaction', async () => {
    const { pool, queries } = fakePool();
    const db = createModuleDb('profile', { pool });
    await db.run({ kind: 'student', claims: { 'qm:uid': '01JTESTSTVDENTA00000000000' } }, (tx) => tx.query('select 1'));
    expect(queries).toEqual([
      ['begin', undefined],
      ['set local role qm_profile', undefined],
      ['select set_config($1, $2, true)', ['request.jwt.claims', '{"qm:uid":"01JTESTSTVDENTA00000000000"}']],
      ['select 1', undefined],
      ['commit', undefined],
    ]);
  });

  it('marks system work with qm.actor', async () => {
    const { pool, queries } = fakePool();
    await createModuleDb('content', { pool }).run({ kind: 'system' }, async () => undefined);
    expect(queries[2]).toEqual(['select set_config($1, $2, true)', ['qm.actor', 'system']]);
  });

  it('refuses a student actor without qm:uid before connecting', async () => {
    const { pool, connects } = fakePool();
    await expect(createModuleDb('profile', { pool }).run({ kind: 'student', claims: { role: 'authenticated' } }, async () => 1)).rejects.toThrow(
      'without qm:uid',
    );
    expect(connects()).toBe(0);
  });

  it('rolls back when the work throws', async () => {
    const { pool, queries } = fakePool();
    await expect(createModuleDb('profile', { pool }).run({ kind: 'system' }, (tx) => tx.query('select boom'))).rejects.toThrow('boom');
    expect(queries.at(-1)).toEqual(['rollback', undefined]);
  });

  it('uses another role and its own connection string when given one', async () => {
    const { pool, queries } = fakePool();
    await createModuleDb('admin', { role: 'qm_admin_consumer', pool }).run({ kind: 'system' }, async () => undefined);
    expect(queries[1]).toEqual(['set local role qm_admin_consumer', undefined]);
    process.env['ADMIN_DATABASE_URL'] = 'postgresql://qm_admin_login@127.0.0.1/postgres';
    delete process.env['ADMIN_CONSUMER_DATABASE_URL'];
    await expect(createModuleDb('admin', { role: 'qm_admin_consumer' }).run({ kind: 'system' }, async () => 1)).rejects.toThrow(
      'ADMIN_CONSUMER_DATABASE_URL is not set',
    );
    delete process.env['ADMIN_DATABASE_URL'];
  });

  it('needs the module connection string', async () => {
    delete process.env['PROFILE_DATABASE_URL'];
    await expect(createModuleDb('profile').run({ kind: 'system' }, async () => 1)).rejects.toThrow('PROFILE_DATABASE_URL is not set');
  });
});

describe('poolSsl', () => {
  it('pins the Supabase root CA for the pooler and direct hosts', () => {
    for (const host of ['aws-0-eu-central-1.pooler.supabase.com:6543', 'db.abcdefghijklmnopqrst.supabase.co:5432', 'AWS-0-EU-CENTRAL-1.POOLER.SUPABASE.COM:6543']) {
      expect(poolSsl(`postgresql://u.ref:p@${host}/postgres`)?.ca).toContain('BEGIN CERTIFICATE');
    }
  });

  it('leaves local and look-alike hosts alone', () => {
    expect(poolSsl('postgres://postgres:postgres@127.0.0.1:54322/postgres')).toBeUndefined();
    expect(poolSsl('postgresql://u:p@aws-0.pooler.supabase.com.example.net:6543/postgres')).toBeUndefined();
  });
});
