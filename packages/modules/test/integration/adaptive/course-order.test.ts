import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { adaptiveApi, call, consumerFor, emptyQueue, event, id, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const COURSE = id(501);
const [AUTHOR, REVIEWER] = [id(502), id(503)];
const [T1, T2] = [id(511), id(512)];
/** Chapter 1 is L1 and L4, chapter 2 is L2; L3 is outside the chapters. L4 was written last. */
const [L1, L2, L3, L4] = [id(521), id(522), id(523), id(524)];
/** Two exercises on L1, then one on each other lesson, by ID in the order in which they were written. */
const [E1, E2, E3, E4, E5] = [id(531), id(532), id(533), id(534), id(535)];

type Locale = 'en' | 'sv';

async function live(owner: pg.Client, itemId: string, type: 'lesson' | 'exercise', position: number, body: object, topics: string[] = [], locales: Locale[] = ['en', 'sv']) {
  await owner.query(
    `insert into content.items (id, course_id, item_type, position, topic_ids, published_version, published_version_en, published_version_sv, created_by) values ($1, $2, $3, $4, $5, 1, $6, $7, $8)`,
    [itemId, COURSE, type, position, topics, locales.includes('en') ? 1 : null, locales.includes('sv') ? 1 : null, AUTHOR],
  );
  for (const locale of locales) await version(owner, itemId, 1, locale, body);
}

const version = (owner: pg.Client, itemId: string, n: number, locale: Locale, body: object) =>
  owner.query(
    `insert into content.item_versions (item_id, version, locale, status, body, content_hash, author_id, reviewer_id, reviewed_at, published_at)
     values ($1, $2, $3, 'published', $4, repeat('0', 64), $5, $6, now(), now())`,
    [itemId, n, locale, JSON.stringify(body), AUTHOR, REVIEWER],
  );

describe.skipIf(url === undefined)('a practice set in the order of the course, against Postgres', () => {
  it('follows the outline when the IDs do not, and a lesson or exercise that moves', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await emptyQueue(owner);
      const chapters = [
        { title: { en: 'One', sv: 'Ett' }, lessonIds: [L1, L4] },
        { title: { en: 'Two', sv: 'Två' }, lessonIds: [L2] },
      ];
      await owner.query('insert into content.courses (id, slug, chapters, created_by) values ($1, $2, $3, $4)', [COURSE, 'lrn50-order', JSON.stringify(chapters), AUTHOR]);
      for (const [i, lesson] of [L1, L2, L3].entries()) await live(owner, lesson, 'lesson', i, { title: lesson });
      // The lesson that was added last is live in Swedish only.
      await live(owner, L4, 'lesson', 3, { title: L4 }, [], ['sv']);
      await live(owner, E1, 'exercise', 1, { lessonId: L1 }, [T1]);
      await live(owner, E2, 'exercise', 0, { lessonId: L1 }, [T1]);
      await live(owner, E3, 'exercise', 0, { lessonId: L2 }, [T2]);
      await live(owner, E4, 'exercise', 0, { lessonId: L3 }, [T2]);
      await live(owner, E5, 'exercise', 0, { lessonId: L4 }, [T1], ['sv']);
      const { consume } = consumerFor(dbFor('adaptive'), NOW_MS);
      for (const [e, topic] of [[E1, T1], [E2, T1], [E3, T2], [E4, T2], [E5, T1]] as const) {
        await send(owner, event('content.published', { itemId: e, itemType: 'exercise', courseId: COURSE, topicIds: [topic], version: 1 }));
      }
      expect((await consume()).body).toMatchObject({ handled: 5, failed: 0 });

      const student = await signIn(owner, NOW_MS, 'lrn50-order');
      const api = adaptiveApi(dbFor('adaptive'), NOW_MS, undefined, true, dbFor('content'));
      const set = async () =>
        ((await call(api.createPracticeSet, '/practice-sets', { token: student.token(), body: { courseId: COURSE, size: 50, focus: 'weak' } })).body as { itemIds: string[] }).itemIds;
      expect(await set()).toEqual([E2, E1, E5, E3, E4]);

      // L1 moves behind L4, the other lesson of its chapter, and stays before chapter 2.
      await owner.query('update content.items set position = 4 where id = $1', [L1]);
      expect(await set()).toEqual([E5, E2, E1, E3, E4]);

      // E1 moves to L2: a draft changes nothing, the published version does.
      await owner.query(
        `insert into content.item_versions (item_id, version, locale, status, body, author_id) values ($1, 2, 'en', 'draft', $2, $3)`,
        [E1, JSON.stringify({ lessonId: L3 }), AUTHOR],
      );
      expect(await set()).toEqual([E5, E2, E1, E3, E4]);
      for (const locale of ['en', 'sv'] as const) await version(owner, E1, 3, locale, { lessonId: L2 });
      await owner.query('update content.items set published_version = 3, published_version_en = 3, published_version_sv = 3 where id = $1', [E1]);
      expect(await set()).toEqual([E5, E2, E3, E1, E4]);

      // L4 goes offline: adaptive hears of no change to E5, which then comes last.
      await owner.query('update content.items set unpublished_at = now() where id = $1', [L4]);
      expect(await set()).toEqual([E2, E3, E1, E4, E5]);

      // An archived course has no order, so the IDs decide.
      await owner.query('update content.courses set archived_at = now() where id = $1', [COURSE]);
      expect(await set()).toEqual([E1, E2, E3, E4, E5]);
    } finally {
      await rollback();
    }
  });
});
