import { assertPublishable } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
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
