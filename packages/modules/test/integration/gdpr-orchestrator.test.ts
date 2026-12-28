import { assertPublishable } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { GDPR_PARTICIPANT_MODULES } from '@qmath/contracts/events';
import { createModuleDb } from '../../src/db.js';
import { checkTrackers, s3ExportStore, type TrackerAlert } from '../../src/profile/gdpr-orchestrator/index.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres (needs the owner, as pg_cron does)
const url = process.env['QMATH_TEST_DATABASE_URL'];

describe.skipIf(url === undefined)('erasure-execute against Postgres', () => {
  it('emits a user.deleted envelope that passes the publisher contract', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query('begin');
      await client.query(`insert into profile.dsr (request_id, user_id, kind, status, requested_by, execute_at, participants, created_at)
        values ('01JTESTDSR1NTEGRAT10N0000A', '01JTESTVSER1NTEGRAT10N000A', 'erasure', 'GRACE', 'admin', now() - interval '1 minute',
                '{content}', '2026-12-04T10:00:00Z')`);
      await client.query('select profile.erasure_execute()');
      const { rows } = await client.query<{ envelope: unknown }>(
        "select envelope from profile.outbox where detail_type = 'user.deleted' and envelope -> 'data' ->> 'userId' = '01JTESTVSER1NTEGRAT10N000A'",
      );
      const envelope = assertPublishable('profile', rows[0]?.envelope);
      expect(envelope.data).toEqual({
        userId: '01JTESTVSER1NTEGRAT10N000A',
        erasureRequestId: '01JTESTDSR1NTEGRAT10N0000A',
        requestedBy: 'admin',
        requestedAt: '2026-12-04T10:00:00Z',
      });
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});

describe.skipIf(url === undefined)('profile-inactivity against Postgres', () => {
  it('warns first, then starts the erasure with envelopes that pass the publisher contract', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const warned = '01JTESTVSER1NACT1VE000000A';
    const due = '01JTESTVSER1NACT1VE000000B';
    try {
      await client.query('begin');
      await client.query(`insert into profile.identity_map (auth_user_id, user_id) values
        ('00000000-0000-4000-8000-00000000ac01', $1), ('00000000-0000-4000-8000-00000000ac02', $2)`, [warned, due]);
      await client.query(`insert into profile.users (user_id, last_active_at, inactivity_warned_at) values
        ($1, now() - interval '25 months', null), ($2, now() - interval '25 months', now() - interval '31 days')`, [warned, due]);
      await client.query('select profile.inactivity_sweep()');
      const out = async (type: string, user: string) =>
        (await client.query<{ envelope: unknown }>(
          `select envelope from profile.outbox where detail_type = $1 and envelope -> 'data' ->> 'userId' = $2`, [type, user])).rows;
      expect(assertPublishable('profile', (await out('user.inactivity.warned', warned))[0]?.envelope).data).toMatchObject({ userId: warned });
      const request = assertPublishable('profile', (await out('user.deletion.requested', due))[0]?.envelope);
      expect(request.data).toMatchObject({ userId: due, requestedBy: 'admin' });
      const { rows } = await client.query<{ participants: string[] }>(`select participants from profile.dsr where user_id = $1`, [due]);
      expect(rows[0]?.participants).toEqual([...GDPR_PARTICIPANT_MODULES]);
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});

describe.skipIf(url === undefined)('profile-inactivity and a request in flight', () => {
  it('leaves an account alone while a student request or admin approval holds its lock', async () => {
    const sweeper = new pg.Client({ connectionString: url });
    const other = new pg.Client({ connectionString: url });
    await Promise.all([sweeper.connect(), other.connect()]);
    const uid = '01JTESTVSER1NACT1VE000000C';
    try {
      await sweeper.query('begin');
      await sweeper.query(`insert into profile.identity_map (auth_user_id, user_id) values ('00000000-0000-4000-8000-00000000ac03', $1)`, [uid]);
      await sweeper.query(`insert into profile.users (user_id, last_active_at, inactivity_warned_at) values ($1, now() - interval '25 months', now() - interval '31 days')`, [uid]);
      // The row is not committed, so a second session cannot lock it by user; it takes the same advisory lock the routes take.
      await other.query('begin');
      await other.query(`select pg_advisory_xact_lock(hashtextextended('profile-dsr:' || $1, 0))`, [uid]);
      expect((await sweeper.query<{ erasures: number }>('select * from profile.inactivity_sweep()')).rows[0]?.erasures).toBe(0);
      await other.query('rollback');
      expect((await sweeper.query<{ erasures: number }>('select * from profile.inactivity_sweep()')).rows[0]?.erasures).toBe(1);
    } finally {
      await other.query('rollback').catch(() => undefined);
      await sweeper.query('rollback');
      await Promise.all([sweeper.end(), other.end()]);
    }
  });
});

describe.skipIf(url === undefined)('profile-inactivity and a sign-in in flight', () => {
  it('skips an account whose Auth row is locked, without waiting, and erases it on the next run', async () => {
    const owner = new pg.Client({ connectionString: url });
    const other = new pg.Client({ connectionString: url });
    await Promise.all([owner.connect(), other.connect()]);
    const uid = '01JTESTVSER1NACT1VE000000D';
    let authId: string | undefined;
    const erasure = async () => (await owner.query(`select 1 from profile.dsr where user_id = $1`, [uid])).rowCount;
    try {
      authId = (await owner.query<{ id: string }>(`insert into auth.users (id, email) values (gen_random_uuid(), 'inactivity-lock@example.invalid') returning id`)).rows[0]?.id;
      await owner.query(`insert into profile.identity_map (auth_user_id, user_id) values ($1, $2)`, [authId, uid]);
      await owner.query(`insert into profile.users (user_id, last_active_at, inactivity_warned_at) values ($1, now() - interval '25 months', now() - interval '31 days')`, [uid]);
      await owner.query(`set statement_timeout = '10s'`);
      await other.query('begin');
      await other.query('select 1 from auth.users where id = $1 for update', [authId]);
      await owner.query('select * from profile.inactivity_sweep()');
      expect(await erasure()).toBe(0);
      await other.query('rollback');
      await owner.query('select * from profile.inactivity_sweep()');
      expect(await erasure()).toBe(1);
    } finally {
      await other.query('rollback').catch(() => undefined);
      await owner.query('reset statement_timeout');
      await owner.query(`delete from profile.outbox where envelope -> 'data' ->> 'userId' = $1`, [uid]);
      await owner.query(`delete from profile.dsr where user_id = $1`, [uid]);
      await owner.query(`delete from profile.users where user_id = $1`, [uid]);
      await owner.query(`delete from profile.identity_map where user_id = $1`, [uid]);
      if (authId) await owner.query(`delete from auth.users where id = $1`, [authId]);
      await Promise.all([owner.end(), other.end()]);
    }
  });
});

describe.skipIf(url === undefined)('gdpr-tracker-check against Postgres', () => {
  it('times a stuck erasure from its start, not from the last acknowledgement', async () => {
    const owner = new pg.Client({ connectionString: url });
    await owner.connect();
    const db = createModuleDb('profile', { connectionString: url ?? '' });
    const ids = ['01JTESTDSRSTVCK00000000001', '01JTESTDSRSTVCK00000000002'];
    try {
      await owner.query(`insert into profile.dsr
          (request_id, user_id, kind, status, requested_by, execute_at, participants, completed_participants, created_at, updated_at)
        values ($1, '01JTESTVSERSTVCK000000000A', 'erasure', 'IN_PROGRESS', 'student', now() - interval '80 hours',
                '{billing,content}', '{content}', now() - interval '80 hours' - interval '7 days', now()),
               ($2, '01JTESTVSERSTVCK000000000B', 'erasure', 'IN_PROGRESS', 'student', now() - interval '10 hours',
                '{billing,content}', '{content}', now() - interval '10 hours' - interval '7 days', now())`, ids);
      const alerts: TrackerAlert[] = [];
      await checkTrackers({ db, ledger: { put: async () => undefined }, exports: s3ExportStore({}), alert: (a) => alerts.push(a) });
      expect(alerts.filter((a) => ids.includes(a.requestId))).toEqual([
        { requestId: ids[0], kind: 'erasure', reason: 'pending-72h', missing: ['billing'] },
      ]);
    } finally {
      await owner.query('delete from profile.dsr where request_id = any ($1)', [ids]);
      await owner.end();
      await db.end();
    }
  });
});
