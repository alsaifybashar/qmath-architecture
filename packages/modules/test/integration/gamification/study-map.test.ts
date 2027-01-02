import { describe, expect, it } from 'vitest';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { call, contractErrors, gamificationApi, id } from './support.js';

const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const LIU = '130.236.1.2';
const HOME = '192.0.2.7';

describe.skipIf(url === undefined)('the study map against Postgres (ADR-0070)', () => {
  it('counts from ten others, keeps the university only with the choice, and forgets it at once', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const api = gamificationApi(dbFor('gamification'), NOW_MS);
      const me = await signIn(owner, NOW_MS, 'studymap-me');
      const courseId = id(900);
      const t = me.token();
      const report = (ip: string) => call(api.reportPresence, '/presence', { method: 'PUT', token: t, body: { courseId }, ip });
      const choose = (share: boolean) => call(api.setCampusSharing, '/presence/sharing', { method: 'PUT', token: t, body: { share, policyVersion: '2026-12-01' } });
      const chosen = async () => (await call(api.getCampusSharing, '/presence/sharing', { token: t })).body;
      const mine = async () => (await owner.query('select course_id, campus from gamification.presence where user_id = $1', [me.uid])).rows;
      const others = (from: number, to: number, campus: string | null, minutesAgo = 1) =>
        owner.query(
          `insert into gamification.presence (user_id, tenant_id, course_id, campus, seen_at)
           select '01JTESTSTVDY' || lpad(n::text, 14, '0'), $1, $2, $3, $4 from generate_series($5::int, $6::int) n`,
          [me.uid, courseId, campus, new Date(NOW_MS - minutesAgo * 60_000).toISOString(), from, to],
        );

      await others(1, 9, 'liu');
      await others(50, 59, 'liu', 11);
      const few = await report(LIU);
      expect(few).toMatchObject({ status: 200, body: { others: 0, campuses: [], sharing: false } });
      expect(contractErrors('Presence', few.body)).toEqual([]);
      expect(await mine()).toEqual([{ course_id: courseId, campus: null }]);

      expect(await chosen()).toEqual({ share: false });
      await others(10, 14, 'liu');
      await others(20, 24, 'kth');
      expect((await choose(true)).body).toEqual({ share: true });
      const many = await report(LIU);
      expect(many.body).toEqual({ others: 15, campuses: [{ campus: 'liu', students: 10 }], sharing: true, campus: 'liu' });
      expect(contractErrors('Presence', many.body)).toEqual([]);
      expect(await mine()).toEqual([{ course_id: courseId, campus: 'liu' }]);

      expect(await chosen()).toEqual({ share: true });
      expect((await choose(false)).body).toEqual({ share: false });
      expect(await chosen()).toEqual({ share: false });
      expect(await mine()).toEqual([{ course_id: courseId, campus: null }]);
      expect((await choose(true)).body).toEqual({ share: true });
      expect((await report(HOME)).body).toMatchObject({ others: 15, sharing: true });
      expect(await mine()).toEqual([{ course_id: courseId, campus: null }]);
    } finally {
      await rollback();
    }
  });
});
