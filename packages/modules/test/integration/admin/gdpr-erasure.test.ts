import { assertPublishable } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { createProfileAdmin } from '../../../src/profile/admin/index.js';
import { rolledBackAdminDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const SUPER = { adminId: '01JTESTGDPRSVPER0000000001', groups: ['admin-super' as const] };
const REQ_A = '01JTESTGDPRREQ0000000000A1';
const REQ_B = '01JTESTGDPRREQ0000000000B1';
const ctx = { correlationId: '01JTESTGDPRC0RRE1AT10N0001' };

describe.skipIf(url === undefined)('admin GDPR erasure through profile, against Postgres', () => {
  it('approve opens grace with ban and event, is idempotent, cancel lifts the ban, redrive re-emits user.deleted', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const auth = (await owner.query<{ id: string }>(`insert into auth.users (id, email) values (gen_random_uuid(), 'gdpr-erasure@example.invalid') returning id`)).rows[0]?.id;
      const userId = '01JTESTGDPRVSER000000000A1';
      await owner.query('insert into profile.identity_map (auth_user_id, user_id) values ($1, $2)', [auth, userId]);
      await owner.query('insert into profile.users (user_id) values ($1)', [userId]);
      const banned = async () => (await owner.query<{ b: boolean }>('select banned_until is not null as b from auth.users where id = $1', [auth])).rows[0]?.b;
      const events = async (type: string) =>
        (await owner.query<{ envelope: unknown }>(`select envelope from profile.outbox where detail_type = $1 and envelope -> 'data' ->> 'userId' = $2`, [type, userId])).rows.map(
          (r) => assertPublishable('profile', r.envelope).data,
        );
      const profile = createProfileAdmin(dbFor('profile'));

      const granted = await profile.approveErasure(SUPER, REQ_A, userId, ctx);
      expect(granted).toMatchObject({ requestId: REQ_A, userId, status: 'GRACE', stuck: false });
      expect(await profile.approveErasure(SUPER, REQ_A, userId, ctx)).toMatchObject({ requestId: REQ_A, status: 'GRACE' });
      expect(await banned()).toBe(true);
      expect(await events('user.deletion.requested')).toEqual([expect.objectContaining({ erasureRequestId: REQ_A, requestedBy: 'admin' })]);
      await expect(profile.approveErasure(SUPER, REQ_B, userId, ctx)).rejects.toMatchObject({ status: 409 });

      expect(await profile.cancelErasure(SUPER, REQ_A, ctx)).toMatchObject({ status: 'CANCELLED' });
      expect(await banned()).toBe(false);
      expect(await events('user.deletion.cancelled')).toEqual([{ userId, erasureRequestId: REQ_A, actor: SUPER.adminId }]);

      await profile.approveErasure(SUPER, REQ_B, userId, ctx);
      await owner.query(`update profile.dsr set status = 'IN_PROGRESS', execute_at = now() - interval '4 days' where request_id = $1`, [REQ_B]);
      await expect(profile.cancelErasure(SUPER, REQ_B, ctx)).rejects.toMatchObject({ status: 409 });
      await profile.redriveErasure(SUPER, REQ_B, ctx);
      expect(await events('user.deleted')).toEqual([expect.objectContaining({ erasureRequestId: REQ_B, requestedBy: 'admin' })]);
      expect((await profile.listErasures(SUPER, undefined, 10)).filter((t) => t.userId === userId).map((t) => [t.requestId, t.status])).toEqual([
        [REQ_B, 'STUCK'],
        [REQ_A, 'CANCELLED'],
      ]);
    } finally {
      await rollback();
    }
  });
});
