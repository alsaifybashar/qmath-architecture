import { assertPublishable } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';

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
