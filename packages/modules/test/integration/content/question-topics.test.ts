import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { toExercise } from '../../../src/content/domain/catalog.js';
import { createExamContentSource } from '../../../src/content/exam-source/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { publishedExercises } from '../../../src/content/repo/content-repo.js';
import { rolledBackContentDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
const correlationId = 'corr-question-topics-0001';
const both = (text: string) => ({ en: text, sv: text });
const question = { type: 'numeric' as const, stem: both('What is 3 + 4?'), answerKey: 7, solution: both('$7$') };

async function setup() {
  const { db, owner, rollback } = await rolledBackContentDb(url as string);
  await owner.query('delete from pgmq.q_content_publish');
  const cms = createContentAdmin(db);
  const files = new Map<string, string>();
  const publish = createContentPublisher({
    db,
    store: { putPublic: async (key, json) => void files.set(key, json), putPremium: async () => undefined, putPrivate: async (key, json) => void files.set(key, json) },
    purge: async () => undefined,
  });
  const { courseId } = await cms.createCourse(author, { title: both('Synthetic course') });
  const topic = async (name: string) => (await cms.createTopic(author, courseId, { title: both(name) })).topicId;
  const topics = { a: await topic('A'), b: await topic('B'), c: await topic('C') };
  const approve = async (itemId: string, version: number) => {
    await cms.submitVersion(author, itemId, version);
    await cms.approveVersion(approver, itemId, version);
  };
  const run = async (itemId: string, version: number) => {
    await cms.publishVersion(approver, itemId, version, { correlationId });
    expect((await publish()).succeeded).toBe(1);
  };
  const goLive = async (itemId: string, version: number) => {
    await approve(itemId, version);
    await run(itemId, version);
  };
  const newLesson = async () => {
    const { itemId } = await cms.createLesson(author, courseId, { title: both('Lesson') });
    await cms.createVersion(author, itemId, { locale: 'en', body: 'Text', changeNote: 'n' });
    return itemId;
  };
  const lessonId = await newLesson();
  await goLive(lessonId, 1);
  const read = <T>(key: string) => JSON.parse(files.get(key) ?? '') as T;
  /** What students can see: the topic names of the lesson in the search file, and of the course in the catalogue. */
  const live = () => ({
    search: read<{ lessons: { lessonId: string; topics: string[] }[] }>('en/search.json').lessons.find((l) => l.lessonId === lessonId)?.topics,
    catalog: read<{ courses: { courseId: string; topics: { title: string }[] }[] }>('en/catalog.json').courses.find((c) => c.courseId === courseId)?.topics.map((t) => t.title).sort(),
  });
  /** Any other publish writes the search file and the catalogue again. */
  const publishAnother = async () => goLive(await newLesson(), 1);
  const events = async (itemId: string) =>
    (
      await owner.query(
        `select o.envelope -> 'data' ->> 'version' as version, o.envelope -> 'data' -> 'topicIds' as topics from content.outbox o
          where o.envelope -> 'data' ->> 'itemId' = $1 and o.detail_type = 'content.published' order by 1`,
        [itemId],
      )
    ).rows.map((r) => [Number(r.version), r.topics]);
  const bankTopics = async (id: string) => {
    const one = (await cms.getQuestion(author, id)).topicIds;
    const { items } = await cms.listQuestions(author, { cursor: { id: ulid() }, limit: 50 });
    expect(items.find((q) => q.questionId === id)?.topicIds).toEqual(one);
    return one;
  };
  return { db, owner, rollback, cms, files, courseId, lessonId, topics, approve, run, goLive, live, publishAnother, events, bankTopics };
}

describe.skipIf(url === undefined)('the topics of a question reach students when their version is published (LRN-18)', () => {
  it('keeps the live topics through a draft, a rejected draft and a second draft, in search, catalogue and event', async () => {
    const t = await setup();
    try {
      const { a, b, c } = t.topics;
      const { questionId: id } = await t.cms.createExercise(author, t.courseId, { ...question, lessonId: t.lessonId, topicIds: [a] });
      await t.goLive(id, 1);
      expect(t.live()).toEqual({ search: ['A'], catalog: ['A'] });

      await t.cms.updateQuestion(author, id, { ...question, topicIds: [b, c] });
      expect(await t.bankTopics(id)).toEqual([b, c]);
      await t.publishAnother();
      expect(t.live()).toEqual({ search: ['A'], catalog: ['A'] });

      await t.cms.submitVersion(author, id, 2);
      await t.cms.rejectVersion(approver, id, 2);
      await t.publishAnother();
      expect(t.live()).toEqual({ search: ['A'], catalog: ['A'] });
      const source = createExamContentSource(t.db);
      expect((await source.question(id, 1))?.topicIds).toEqual([a]);

      // A save without topicIds keeps those of the newest version, not the live ones.
      await t.cms.updateQuestion(author, id, { ...question, answerKey: 8 });
      expect(await t.bankTopics(id)).toEqual([b, c]);
      await t.goLive(id, 3);
      expect(t.live()).toEqual({ search: ['B', 'C'], catalog: ['B', 'C'] });
      expect((await source.question(id, 3))?.topicIds).toEqual([b, c]);
      expect(await t.events(id)).toEqual([[1, [a]], [3, [b, c]]]);
      expect((JSON.parse(t.files.get(`grading-packs/${id}/3.json`) ?? '') as { topicIds: string[] }).topicIds).toEqual([b, c]);

      const [listed] = await t.db.run({ kind: 'system' }, (tx) => publishedExercises(tx, t.courseId, t.lessonId, 'en', false));
      expect(listed && toExercise(listed)).toEqual({ exerciseId: id, type: 'numeric', stem: question.stem.en });
    } finally {
      await t.rollback();
    }
  });

  it('publishes an approved version with its own topics after a newer draft changed them', async () => {
    const t = await setup();
    try {
      const { a, b, c } = t.topics;
      const { questionId: id } = await t.cms.createExercise(author, t.courseId, { ...question, lessonId: t.lessonId, topicIds: [a] });
      await t.goLive(id, 1);
      await t.cms.updateQuestion(author, id, { ...question, topicIds: [b] });
      await t.approve(id, 2);
      await t.cms.updateQuestion(author, id, { ...question, topicIds: [c] });
      await t.run(id, 2);
      expect(t.live()).toEqual({ search: ['B'], catalog: ['B'] });
      expect(await t.bankTopics(id)).toEqual([c]);
    } finally {
      await t.rollback();
    }
  });

  it('copies the newest topics to an exam question or exercise made from the question, and publishes each on its own', async () => {
    const t = await setup();
    try {
      const { a, b } = t.topics;
      const { questionId: id } = await t.cms.createExercise(author, t.courseId, { ...question, lessonId: t.lessonId, topicIds: [a] });
      await t.goLive(id, 1);
      await t.cms.updateQuestion(author, id, { ...question, topicIds: [b] });
      const exam = await t.cms.attachItem(author, id, { itemType: 'examQuestion' });
      await t.goLive(exam.itemId, 2);
      expect(await t.events(exam.itemId)).toEqual([[2, [b]]]);
      expect(t.live()).toEqual({ search: ['A'], catalog: ['A', 'B'] });

      const { questionId: examFirst } = await t.cms.createExamQuestion(author, t.courseId, { ...question, topicIds: [a] });
      await t.cms.updateQuestion(author, examFirst, { ...question, topicIds: [b] });
      const exercise = await t.cms.attachItem(author, examFirst, { itemType: 'exercise', lessonId: t.lessonId });
      await t.goLive(exercise.itemId, 2);
      expect(await t.events(exercise.itemId)).toEqual([[2, [b]]]);
    } finally {
      await t.rollback();
    }
  });

  it('keeps the topics of the item for a version saved before this change, live or draft', async () => {
    const t = await setup();
    try {
      const { a, b } = t.topics;
      const { questionId: id } = await t.cms.createExercise(author, t.courseId, { ...question, lessonId: t.lessonId, topicIds: [a] });
      await t.owner.query(`update content.item_versions set body = body - 'topicIds' where item_id = $1`, [id]);
      expect(await t.bankTopics(id)).toEqual([a]);
      await t.goLive(id, 1);
      expect(t.live()).toEqual({ search: ['A'], catalog: ['A'] });
      expect(await t.events(id)).toEqual([[1, [a]]]);

      await t.cms.updateQuestion(author, id, question);
      expect(await t.bankTopics(id)).toEqual([a]);
      await t.cms.updateQuestion(author, id, { ...question, topicIds: [b] });
      await t.goLive(id, 3);
      expect(t.live()).toEqual({ search: ['B'], catalog: ['B'] });
    } finally {
      await t.rollback();
    }
  });
});
