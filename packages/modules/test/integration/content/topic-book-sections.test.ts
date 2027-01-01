import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { contractErrors } from '../admin/rolled-back-db.js';
import { rolledBackContentDb } from './rolled-back-db.js';

const url = process.env['QMATH_TEST_DATABASE_URL'];
const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
const title = { en: 'Eigenvalues', sv: 'Egenvärden' };
const section = (n: number) => ({ bookId: 'a-book', sectionId: `sec-${n}`, title: `4.${n} Section "${n}"` });

describe.skipIf(url === undefined)('sections of books on a topic, against Postgres as qm_content', () => {
  it('saves at most five, puts them into the catalogue at once, and keeps, replaces and removes them', async () => {
    const { db, owner, rollback } = await rolledBackContentDb(url as string);
    try {
      const cms = createContentAdmin(db);
      const { courseId } = await cms.createCourse(author, { title });
      const { topicId } = await cms.createTopic(author, courseId, { title, bookSections: [section(1), section(1)] });
      const itemId = ulid();
      await owner.query(
        `insert into content.items (id, course_id, item_type, created_by, published_version, published_version_sv, topic_ids) values ($1, $2, 'lesson', $3, 1, 1, $4)`,
        [itemId, courseId, ulid(), [topicId]],
      );
      await owner.query(
        `insert into content.item_versions (item_id, version, locale, status, body, content_hash, author_id, reviewer_id, published_at)
         values ($1, 1, 'sv', 'published', '{"title": "Lektion", "markdown": "Text"}', repeat('a', 64), $2, $3, now())`,
        [itemId, ulid(), ulid()],
      );
      await owner.query('delete from pgmq.q_content_publish');

      const save = (input: object) => cms.renameTopic(author, courseId, topicId, { title, ...input });
      /** What the topic says in `catalog.json` after the publisher has run, and how many messages it read. */
      const publish = async () => {
        const files = new Map<string, string>();
        const store = { putPublic: async (key: string, json: string) => void files.set(key, json), putPremium: async () => {}, putPrivate: async () => {} };
        const { read, succeeded } = await createContentPublisher({ db, store, purge: async () => {} })();
        expect(succeeded).toBe(read);
        if (read === 0) return undefined;
        const catalog = JSON.parse(files.get('sv/catalog.json') ?? '') as { courses: { courseId: string; topics: { topicId: string }[] }[] };
        expect(contractErrors('CmsTopic', (await cms.getCourse(author, courseId)).topics[0])).toEqual([]);
        return catalog.courses.find((c) => c.courseId === courseId)?.topics;
      };
      const listed = { topicId, title: title.sv, hasExercises: false };

      expect((await cms.getCourse(author, courseId)).topics).toMatchObject([{ topicId, bookSections: [section(1)] }]);
      const five = [1, 2, 3, 4, 5].map(section);
      expect(await save({ bookSections: five })).toMatchObject({ bookSections: five });
      expect(await publish()).toEqual([{ ...listed, bookSections: five }]);
      await expect(save({ bookSections: [...five, section(6)] })).rejects.toMatchObject({ code: '23514' });

      // A save that does not name them keeps them, and asks for no new catalogue.
      expect(await save({})).toMatchObject({ bookSections: five });
      expect(await publish()).toBeUndefined();

      expect(await save({ bookSections: [] })).toMatchObject({ bookSections: [] });
      expect(await publish()).toEqual([listed]);
    } finally {
      await rollback();
    }
  }, 60_000);
});
