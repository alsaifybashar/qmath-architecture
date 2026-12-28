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

// Only the Auth user and the profile rows that another session must see are committed; the sweep runs inside a transaction that is
// rolled back, so no event reaches the outbox and the dispatcher has nothing to put on a queue.
describe.skipIf(url === undefined)('profile-inactivity and a row locked by another session', () => {
  it.each([
    ['Auth row', 'auth', '01JTESTVSER1NACT1VE000000D', '00000000-0000-4000-8000-00000000ac04'],
    ['profile row', 'profile', '01JTESTVSER1NACT1VE000000E', '00000000-0000-4000-8000-00000000ac05'],
  ])('skips an account whose %s is locked, without waiting, and erases it on the next run', async (_name, lock, uid, authId) => {
    const owner = new pg.Client({ connectionString: url });
    const sweeper = new pg.Client({ connectionString: url });
    const other = new pg.Client({ connectionString: url });
    await Promise.all([owner.connect(), sweeper.connect(), other.connect()]);
    const sweep = async () => (await sweeper.query<{ erasures: number; failures: number }>('select * from profile.inactivity_run()')).rows[0];
    try {
      await owner.query(`insert into auth.users (id, email) values ($1::uuid, $2)`, [authId, `inactivity-${lock}@example.invalid`]);
      await owner.query(`insert into profile.identity_map (auth_user_id, user_id) values ($1::uuid, $2)`, [authId, uid]);
      await owner.query(
        `insert into profile.users (user_id, last_active_at, inactivity_warned_at) values ($1, now() - interval '25 months', now() - interval '31 days')`, [uid]);
      await sweeper.query('begin');
      await sweeper.query(`set local statement_timeout = '10s'`);
      await other.query('begin');
      await other.query(lock === 'auth' ? 'select 1 from auth.users where id = $1::uuid for update' : 'select 1 from profile.users where user_id = $1 for update',
        [lock === 'auth' ? authId : uid]);
      expect(await sweep()).toMatchObject({ erasures: 0, failures: 0 });
      await other.query('rollback');
      expect(await sweep()).toMatchObject({ erasures: 1, failures: 0 });
    } finally {
      await other.query('rollback').catch(() => undefined);
      await sweeper.query('rollback').catch(() => undefined);
      await owner.query(`delete from profile.users where user_id = $1`, [uid]);
      await owner.query(`delete from profile.identity_map where user_id = $1`, [uid]);
      await owner.query(`delete from auth.users where id = $1::uuid`, [authId]);
      await Promise.all([owner.end(), sweeper.end(), other.end()]);
    }
  }, 60_000);
});

describe.skipIf(url === undefined)('profile-inactivity and a paid plan', () => {
  it('neither warns nor erases an account on a paid plan, drops its warning, and still warns a free account', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const warn = '01JTESTVSER1NACT1VE000000F';
    const erase = '01JTESTVSER1NACT1VE000000G';
    const control = '01JTESTVSER1NACT1VE000000H';
    try {
      await client.query('begin');
      await client.query(`insert into profile.identity_map (auth_user_id, user_id) values
        ('00000000-0000-4000-8000-00000000ac06', $1), ('00000000-0000-4000-8000-00000000ac07', $2), ('00000000-0000-4000-8000-00000000ac08', $3)`, [warn, erase, control]);
      await client.query(`insert into profile.users (user_id, last_active_at, inactivity_warned_at, tier) values
        ($1, now() - interval '25 months', null, 'premium'), ($2, now() - interval '25 months', now() - interval '31 days', 'premium'),
        ($3, now() - interval '25 months', null, 'free')`, [warn, erase, control]);
      const { rows } = await client.query<{ warned: number; erasures: number; failures: number }>('select * from profile.inactivity_run()');
      expect(rows[0]?.failures).toBe(0);
      const events = await client.query(`select 1 from profile.outbox where envelope -> 'data' ->> 'userId' = any ($1::text[])`, [[warn, erase]]);
      expect(events.rowCount).toBe(0);
      expect((await client.query(`select 1 from profile.outbox where detail_type = 'user.inactivity.warned' and envelope -> 'data' ->> 'userId' = $1`, [control])).rowCount).toBe(1);
      expect((await client.query(`select 1 from profile.dsr where user_id = any ($1::text[])`, [[warn, erase]])).rowCount).toBe(0);
      const state = await client.query<{ user_id: string; warned: boolean }>(
        `select user_id, inactivity_warned_at is not null as warned from profile.users where user_id = any ($1::text[]) order by user_id`, [[warn, erase, control]]);
      expect(state.rows).toEqual([{ user_id: warn, warned: false }, { user_id: erase, warned: false }, { user_id: control, warned: true }]);
    } finally {
      await client.query('rollback');
      await client.end();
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
