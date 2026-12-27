import { describe, expect, it } from 'vitest';
import { reconcileDashboards } from '../../../src/adaptive/engine/reconcile.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { adaptiveApi, call, consumerFor, emptyQueue, event, id, linksFrom, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const [COURSE, AUTHOR, LESSON] = [id(601), id(602), id(603)];
const [INTEGRALS, LIMITS, ALGEBRA] = [id(611), id(612), id(613)];
const [I1, I2, I3, A1, A2] = [id(621), id(622), id(623), id(624), id(625)];

describe.skipIf(url === undefined)('topics that build on others, against Postgres', () => {
  it('leads with the weak earlier topic, from an event and in the nightly job, as soon as content links them', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const [db, content] = [dbFor('adaptive'), dbFor('content')];
      await emptyQueue(owner);
      await owner.query('delete from adaptive.mastery');
      await owner.query('insert into content.courses (id, slug, created_by) values ($1, $2, $3)', [COURSE, 'lrn51-links', AUTHOR]);
      for (const t of [INTEGRALS, LIMITS, ALGEBRA]) {
        await owner.query('insert into content.topics (id, course_id, title, created_by) values ($1, $2, $3, $4)', [t, COURSE, JSON.stringify({ en: t, sv: t }), AUTHOR]);
      }
      const student = await signIn(owner, NOW_MS, 'lrn51-links');
      const { consume } = consumerFor(db, NOW_MS, undefined, content);
      const api = adaptiveApi(db, NOW_MS);
      const next = async () =>
        ((await call(api.listRecommendations, '/recommendations', { token: student.token() })).body as { items: { topicId: string; reasonCode: string; reason: { sv: string } }[] }).items;
      const wrong = (exerciseId: string, topicId: string) =>
        event('exercise.attempted', { userId: student.uid, exerciseId, lessonId: LESSON, topicIds: [topicId], score: 0, maxScore: 1, correct: false, durationSec: 60 });

      for (const [e, topic] of [[I1, INTEGRALS], [I2, INTEGRALS], [I3, INTEGRALS], [A1, ALGEBRA], [A2, ALGEBRA]] as const) {
        await send(owner, event('content.published', { itemId: e, itemType: 'exercise', courseId: COURSE, topicIds: [topic], version: 1 }));
      }
      expect((await consume()).body).toMatchObject({ handled: 5, failed: 0 });
      // Algebra enters at the prior, so integrals are the weaker of the two.
      await send(owner, event('lesson.completed', { userId: student.uid, lessonId: LESSON, courseId: COURSE, topicIds: [ALGEBRA] }));
      await send(owner, wrong(I1, INTEGRALS));
      expect((await consume()).body).toMatchObject({ handled: 2, failed: 0 });
      expect((await next()).map((r) => [r.topicId, r.reasonCode])).toEqual([[INTEGRALS, 'WEAK_TOPIC'], [ALGEBRA, 'WEAK_TOPIC']]);

      // Through limits, which the student never practised.
      const link = (topic: string, ...earlier: string[]) => owner.query('update content.topics set builds_on = $2 where id = $1', [topic, earlier]);
      await link(INTEGRALS, LIMITS);
      await link(LIMITS, ALGEBRA);
      await send(owner, wrong(I2, INTEGRALS));
      expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
      const ranked = await next();
      expect(ranked.map((r) => [r.topicId, r.reasonCode])).toEqual([[ALGEBRA, 'EARLIER_TOPIC'], [INTEGRALS, 'WEAK_TOPIC']]);
      expect(ranked[0]?.reason.sv).toBe('Börja här. Ett annat område som du har svårt för bygger på det här');

      // The nightly job sees that a link is gone, and that it is back.
      const night = async (days: number) => {
        expect(await reconcileDashboards(db, { topicLinks: linksFrom(content), now: NOW_MS + days * 86_400_000 })).toMatchObject({ rebuilt: 1, failed: 0 });
        return (await next()).map((r) => r.topicId);
      };
      await link(LIMITS);
      expect(await night(1)).toEqual([INTEGRALS, ALGEBRA]);
      await link(LIMITS, ALGEBRA);
      expect(await night(2)).toEqual([ALGEBRA, INTEGRALS]);
    } finally {
      await rollback();
    }
  });
});
