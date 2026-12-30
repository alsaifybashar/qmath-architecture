import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { buildArtifacts } from '../publisher/bundle.js';
import { createExamContentSource } from './index.js';

const Q = '01JTESTCNTQ000000000000001';
const COURSE = '01JTESTCNTC000000000000001';
const row = {
  item_type: 'examQuestion', question_id: Q, lesson_id: null, course_id: COURSE, topic_ids: ['t1'], premium: true, type: 'numeric', stem: { en: 'What is 2+2?', sv: 'Vad är 2+2?' },
  answer_key: 4, tolerance: '0.01', units: null, symbolic_form: null, rubric: null, solution: null,
};

describe('createExamContentSource', () => {
  it('returns the published question with its bank answer data, read as content (system), filtered on that exact version', async () => {
    const { db, calls } = fakeDb(() => [row]);
    expect(await createExamContentSource(db).question(Q, 3)).toEqual({
      itemId: Q, itemType: 'examQuestion', questionId: Q, version: 3, courseId: COURSE, type: 'numeric', stem: row.stem, answerKey: 4, tolerance: 0.01, topicIds: ['t1'], premium: true,
    });
    expect(calls[0]?.actor).toEqual({ kind: 'system' });
    expect(calls[0]?.values).toEqual([Q, 3]);
    expect(calls[0]?.text).toMatch(/\$2 in \(i.published_version_en, i.published_version_sv\)\s+and i.unpublished_at is null/);
  });

  it('carries the step-by-step solution in the projection (ADR-0047)', async () => {
    const solution = { en: 'Add: $2+2=4$.', sv: 'Addera: $2+2=4$.' };
    const { db, calls } = fakeDb(() => [{ ...row, solution }]);
    expect((await createExamContentSource(db).question(Q, 3))?.solution).toEqual(solution);
    expect(calls[0]?.text).toContain('q.solution');
  });

  it('carries the answer rule and the typical errors of a question that has them (ADR-0064)', async () => {
    const [answerRule, typicalErrors] = [{ kind: 'matrix' }, [{ answer: '2|1', feedback: { en: 'a', sv: 'a' } }]];
    const { db, calls } = fakeDb(() => [{ ...row, answer_rule: answerRule, typical_errors: typicalErrors }]);
    expect(await createExamContentSource(db).question(Q, 3)).toMatchObject({ answerRule, typicalErrors });
    expect(calls[0]?.text).toContain('q.answer_rule, q.typical_errors');
  });

  it('carries the variables of a question that has them', async () => {
    const variables = [{ name: 'a', min: 1, max: 5, step: 1 }];
    const { db, calls } = fakeDb(() => [{ ...row, variables }]);
    expect((await createExamContentSource(db).question(Q, 3))?.variables).toEqual(variables);
    expect(calls[0]?.text).toContain('q.variables');
  });

  it('returns undefined for a version that is not published now', async () => {
    const { db } = fakeDb(() => []);
    expect(await createExamContentSource(db).question(Q, 1)).toBeUndefined();
  });

  it('returns undefined and logs only the item ID when the published item has no bank version', async () => {
    const logs: Record<string, string | number>[] = [];
    const { db } = fakeDb(() => [{ ...row, type: null, stem: null, answer_key: null, tolerance: null }]);
    expect(await createExamContentSource(db, (e) => logs.push(e)).question(Q, 2)).toBeUndefined();
    expect(logs).toEqual([{ level: 'warn', msg: 'published exam question has no bank version or course', itemId: Q, version: 2 }]);
  });

  it('throws on a database failure, so the exams consumer retries', async () => {
    const { db } = fakeDb(() => new Error('db down'));
    await expect(createExamContentSource(db).question(Q, 1)).rejects.toThrow('db down');
  });

  describe('template (ADR-0045)', () => {
    const tRow = {
      course_id: COURSE, premium: true, title: { en: 'Exam', sv: 'Tenta' }, duration_sec: 3600, question_count: 10, selection: { types: ['tf'] }, pass_ratio: '0.6',
    };

    it('returns the template at the published version, read as content (system), with the item premium flag', async () => {
      const { db, calls } = fakeDb(() => [tRow]);
      expect(await createExamContentSource(db).template(Q, 2)).toEqual({
        templateId: Q, version: 2, courseId: COURSE, title: tRow.title, durationSec: 3600, questionCount: 10, selection: { types: ['tf'] }, passRatio: 0.6, premium: true,
      });
      expect(calls[0]?.actor).toEqual({ kind: 'system' });
      expect(calls[0]?.values).toEqual([Q, 2]);
      expect(calls[0]?.text).toContain('t.version = $2');
      expect(calls[0]?.text).toMatch(/item_type = 'examTemplate' and \$2 in \(i.published_version_en, i.published_version_sv\)\s+and i.unpublished_at is null/);
    });

    it('returns undefined for a version that is not published now', async () => {
      expect(await createExamContentSource(fakeDb(() => []).db).template(Q, 1)).toBeUndefined();
    });

    it('returns undefined and logs only the item ID when the published item has no template version', async () => {
      const logs: Record<string, string | number>[] = [];
      const { db } = fakeDb(() => [{ ...tRow, title: null }]);
      expect(await createExamContentSource(db, (e) => logs.push(e)).template(Q, 2)).toBeUndefined();
      expect(logs).toEqual([{ level: 'warn', msg: 'published exam template has no template version or course', itemId: Q, version: 2 }]);
    });

    it('throws on a database failure, so the exams consumer retries', async () => {
      await expect(createExamContentSource(fakeDb(() => new Error('db down')).db).template(Q, 1)).rejects.toThrow('db down');
    });
  });

  it('reads an attached exercise by its item ID with its own question and lesson, and keys the grading pack by question (ADR-0049)', async () => {
    const ITEM = '01JTESTCNT1TEM000000000001';
    const LESSON = '01JTESTCNT1ESS0N0000000001';
    const { db, calls } = fakeDb(() => [{ ...row, item_type: 'exercise', lesson_id: LESSON }]);
    const read = await createExamContentSource(db).question(ITEM, 3);
    expect(read).toMatchObject({ itemId: ITEM, itemType: 'exercise', questionId: Q, lessonId: LESSON });
    expect(calls[0]?.text).toContain('q.question_id = coalesce(i.question_id, i.id)');
    const pack = buildArtifacts({ itemId: ITEM, itemType: 'exercise', questionId: Q, courseId: COURSE, premium: true, topicIds: [], version: 3, bodies: { en: {} } }).gradingPack;
    expect(pack?.key).toBe(`grading-packs/${read?.questionId}/${read?.version}.json`);
  });
});
