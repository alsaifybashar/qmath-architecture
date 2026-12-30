import { describe, expect, it } from 'vitest';
import type { Sql } from '@qmath/events';
import { candidates, projectPublished, projectUnpublished } from './projection.js';
import type { ExamContentSource, PublishedQuestion, PublishedTemplate } from './projection.js';

const QID = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';
const TID = '01JF8Z3K5M7Q9R2T4V6X8Y0A1C';
const CID = '01JF8Z3K5M7Q9R2T4V6X8Y0A1D';
const JOB = '01JF8Z3K5M7Q9R2T4V6X8Y0A1E';

function recorder(rows: object[] = []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text: text.replace(/\s+/g, ' '), values });
      return { rows: rows as R[] };
    },
  };
  return { tx, calls };
}

const question: PublishedQuestion = {
  itemId: QID, itemType: 'examQuestion', questionId: QID, version: 3, courseId: CID, type: 'numeric', stem: { en: 'x?', sv: 'x?' }, answerKey: 4,
  tolerance: 0.01, topicIds: ['algebra'], premium: false,
};
const template: PublishedTemplate = {
  templateId: TID, version: 2, courseId: CID, title: { en: 'T', sv: 'T' }, durationSec: 600, questionCount: 5,
  selection: { topicIds: ['algebra'] }, passRatio: 0.6, premium: true,
};
const source = (over: Partial<ExamContentSource> = {}): ExamContentSource => ({
  question: async () => question,
  template: async () => template,
  ...over,
});
const published = (itemType: 'examQuestion' | 'exercise' | 'examTemplate' | 'lesson', itemId: string, version: number) => ({
  itemType, itemId, version, courseId: CID, topicIds: ['algebra'], locales: ['en' as const], publishJobId: JOB,
});

describe('projectPublished', () => {
  it('upserts a question with its answer key behind a version guard', async () => {
    const { tx, calls } = recorder();
    await projectPublished(tx, published('examQuestion', QID, 3), source());
    expect(calls).toHaveLength(1);
    expect(calls[0]?.text).toContain('insert into exams.question_bank');
    expect(calls[0]?.text).toContain('where q.version < excluded.version or (q.version = excluded.version and q.unpublished_at is not null)');
    expect(calls[0]?.values.slice(0, 10)).toEqual([QID, 'examQuestion', QID, null, 3, CID, 'numeric', '{"en":"x?","sv":"x?"}', '4', 0.01]);
    expect(calls[0]?.values[15]).toBeNull();
  });

  it('projects an exercise under its own item ID with its question and lesson, and skips a type mismatch (ADR-0049)', async () => {
    const XID = '01JF8Z3K5M7Q9R2T4V6X8Y0A1F';
    const LID = '01JF8Z3K5M7Q9R2T4V6X8Y0A1G';
    const exercise = { ...question, itemId: XID, itemType: 'exercise' as const, lessonId: LID };
    const { tx, calls } = recorder();
    await projectPublished(tx, published('exercise', XID, 3), source({ question: async () => exercise }));
    expect(calls[0]?.text).toContain('on conflict (item_id)');
    expect(calls[0]?.values.slice(0, 4)).toEqual([XID, 'exercise', QID, LID]);
    await projectPublished(tx, published('examQuestion', XID, 3), source({ question: async () => exercise }));
    expect(calls).toHaveLength(1);
  });

  it('copies the step-by-step solution when content provides one (ADR-0047)', async () => {
    const { tx, calls } = recorder();
    const solution = { en: '$x = 4$', sv: '$x = 4$' };
    await projectPublished(tx, published('examQuestion', QID, 3), source({ question: async () => ({ ...question, solution }) }));
    expect(calls[0]?.text).toContain('solution = excluded.solution');
    expect(calls[0]?.values[15]).toBe(JSON.stringify(solution));
  });

  it('copies the variables of a question that has them', async () => {
    const { tx, calls } = recorder();
    const variables = [{ name: 'a', min: 1, max: 5, step: 1 }];
    await projectPublished(tx, published('examQuestion', QID, 3), source({ question: async () => ({ ...question, variables }) }));
    await projectPublished(tx, published('examQuestion', QID, 3), source());
    // First, attempts that still read the projection keep the fixed question it held.
    expect(calls[0]?.text).toContain("where i.question_id = $1 and i.params = '{}'");
    expect(calls[0]?.values).toEqual([QID, QID]);
    expect(calls[1]?.text).toContain('variables = excluded.variables');
    expect(calls.slice(1).map((c) => c.values[17])).toEqual([JSON.stringify(variables), null]);
  });

  it('keeps the fixed question for the attempts at an exercise by its item, not by its question', async () => {
    const { tx, calls } = recorder();
    const exercise = { ...question, itemId: TID, itemType: 'exercise' as const, variables: [{ name: 'a', min: 1, max: 5, step: 1 }] };
    await projectPublished(tx, published('exercise', TID, 3), source({ question: async () => exercise }));
    expect(calls[0]?.text).toContain('update exams.exercise_attempts i set params = ');
    expect(calls[0]?.text).toContain("where i.exercise_id = $1 and i.params = '{}' and b.item_id = $2 and b.variables is null");
    expect(calls[0]?.values).toEqual([TID, TID]);
  });

  it('upserts a template with a validated selection', async () => {
    const { tx, calls } = recorder();
    await projectPublished(tx, published('examTemplate', TID, 2), source());
    expect(calls[0]?.text).toContain('insert into exams.templates');
    expect(calls[0]?.text).toContain('where t.version < excluded.version');
    expect(calls[0]?.values).toEqual([TID, 2, CID, '{"en":"T","sv":"T"}', 600, 5, '{"topicIds":["algebra"]}', true, 0.6]);
  });

  it('copies the answer rule and the typical errors of a question that has them (ADR-0064)', async () => {
    const { tx, calls } = recorder();
    const answerRule = { kind: 'matrix' } as const;
    const typicalErrors = [{ answer: '2|1', feedback: { en: 'a', sv: 'a' } }];
    await projectPublished(tx, published('examQuestion', QID, 3), source({ question: async () => ({ ...question, answerRule, typicalErrors }) }));
    await projectPublished(tx, published('examQuestion', QID, 3), source());
    expect(calls[0]?.text).toContain('answer_rule = excluded.answer_rule, typical_errors = excluded.typical_errors');
    expect(calls.map((c) => c.values.slice(18))).toEqual([[JSON.stringify(answerRule), JSON.stringify(typicalErrors)], [null, null]]);
  });

  it('ignores item types exams does not project', async () => {
    const { tx, calls } = recorder();
    await projectPublished(tx, published('lesson', QID, 1), source());
    expect(calls).toHaveLength(0);
  });

  it('skips a version content no longer publishes, so an unpublish that arrived first wins', async () => {
    const { tx, calls } = recorder();
    await projectPublished(tx, published('examQuestion', QID, 3), source({ question: async () => undefined }));
    await projectPublished(tx, published('examQuestion', QID, 4), source());
    await projectPublished(tx, published('examTemplate', TID, 2), source({ template: async () => undefined }));
    expect(calls).toHaveLength(0);
  });

  it('throws, so the queue retries, when content cannot be reached', async () => {
    const { tx, calls } = recorder();
    const down = source({ question: async () => { throw new Error('content down'); } });
    await expect(projectPublished(tx, published('examQuestion', QID, 3), down)).rejects.toThrow('content down');
    expect(calls).toHaveLength(0);
  });

  it('rejects a template whose selection could widen the pool', async () => {
    const { tx, calls } = recorder();
    const bad = source({ template: async () => ({ ...template, selection: { topics: ['x'] } }) });
    await expect(projectPublished(tx, published('examTemplate', TID, 2), bad)).rejects.toThrow(/unknown keys/);
    expect(calls).toHaveLength(0);
  });

  it('is idempotent: a redelivery sends the same guarded upsert', async () => {
    const { tx, calls } = recorder();
    await projectPublished(tx, published('examQuestion', QID, 3), source());
    await projectPublished(tx, published('examQuestion', QID, 3), source());
    expect(calls[1]).toEqual(calls[0]);
  });
});

describe('projectUnpublished', () => {
  it('hides only the same or an older version', async () => {
    const { tx, calls } = recorder();
    await projectUnpublished(tx, { itemType: 'examQuestion', itemId: QID, version: 3 });
    await projectUnpublished(tx, { itemType: 'exercise', itemId: QID, version: 3 });
    await projectUnpublished(tx, { itemType: 'examTemplate', itemId: TID, version: 2 });
    await projectUnpublished(tx, { itemType: 'lesson', itemId: TID, version: 2 });
    expect(calls.map((c) => c.text)).toEqual([
      'update exams.question_bank set unpublished_at = now() where item_id = $1 and version <= $2 and unpublished_at is null',
      'update exams.question_bank set unpublished_at = now() where item_id = $1 and version <= $2 and unpublished_at is null',
      'update exams.templates set unpublished_at = now() where template_id = $1 and version <= $2 and unpublished_at is null',
    ]);
  });
});

describe('candidates', () => {
  it('reads published questions of the course and hides premium ones from free templates', async () => {
    const { tx, calls } = recorder([{ questionId: QID, version: 3, type: 'numeric', topicIds: ['algebra'] }]);
    expect(await candidates(tx, CID, false)).toHaveLength(1);
    expect(calls[0]?.text).toContain("item_type = 'examQuestion' and unpublished_at is null and ($2 or not premium)");
    expect(calls[0]?.values).toEqual([CID, false]);
  });
});
