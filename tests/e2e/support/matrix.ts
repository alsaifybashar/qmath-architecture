import { expect } from '@playwright/test';
import { COURSE, LIMITS_TOPIC, NEXT_LESSON } from '../journeys/journey.js';
import { postInternal, pump, SETTLE, type Stack } from './stack.js';

/** A course of its own, so that the other exams never draw these questions. */
const MATRIX_COURSE = '01JE2EMATR1XC0VRSE00000000';
/** No other exercise has it, so no practice or review of another journey draws these. */
const MATRIX_TOPIC = '01JE2EMATR1XT0P1C000000000';
const REVIEWER = '01JDEVSEEDREV1EWER00000000';
export const MATRIX_EXAM_TITLE = { en: 'Vectors and matrices (e2e)', sv: 'Vektorer och matriser (e2e)' };

/** `typical`: the wrong answer that has a text of the author. */
const QUESTIONS = [
  {
    question: '01JE2EMATR1XQ1000000000000',
    exercise: '01JE2EMATR1XE1000000000000',
    position: 97,
    grid: { rows: 3, cols: 1 },
    stem: { en: 'Write the vector from $(1, 1, 1)$ to $(2, 3, 0)$.', sv: 'Skriv vektorn från $(1, 1, 1)$ till $(2, 3, 0)$.' },
    key: '1|2|-1',
    typical: { answer: '-1|-2|1', feedback: { en: 'This vector points the other way.', sv: 'Den här vektorn pekar åt andra hållet.' } },
  },
  {
    question: '01JE2EMATR1XQ2000000000000',
    exercise: '01JE2EMATR1XE2000000000000',
    position: 98,
    grid: { rows: 2, cols: 2 },
    stem: { en: 'Write the transpose of $\\begin{pmatrix} 1/2 & 3 \\\\ 2 & 4 \\end{pmatrix}$.', sv: 'Skriv transponatet av $\\begin{pmatrix} 1/2 & 3 \\\\ 2 & 4 \\end{pmatrix}$.' },
    key: '1/2;2|3;4',
    typical: { answer: '1/2;3|2;4', feedback: { en: 'This is the matrix itself.', sv: 'Det här är själva matrisen.' } },
  },
];

/**
 * A question whose answer is a vector and one whose answer is a matrix (ADR-0064), as exercises of the seeded lesson
 * "Derivatives", after its own and before the one with random numbers, and as a free exam. As the CMS stores them: a student sees only `grid` of the rule.
 */
export async function publishMatrixQuestions(stack: Stack): Promise<void> {
  await stack.sql(
    `insert into content.courses (id, slug, title, created_by)
     select '${MATRIX_COURSE}', 'e2e-matrices', $1::jsonb, created_by from content.courses where id = '${COURSE}' on conflict do nothing`,
    [JSON.stringify(MATRIX_EXAM_TITLE)],
  );
  for (const { question, exercise, position, grid, stem, key, typical } of QUESTIONS) {
    await stack.sql(
      `insert into content.questions (question_id, version, type, stem, answer_key, solution, answer_rule, typical_errors, author_id)
       select $1, 1, 'symbolic', $2::jsonb, $3::jsonb, $4::jsonb, '{"kind": "matrix"}'::jsonb, $5::jsonb, created_by from content.courses where id = '${COURSE}'
       on conflict do nothing`,
      [question, JSON.stringify(stem), JSON.stringify(key), JSON.stringify({ en: 'Go through it entry by entry.', sv: 'Gå igenom ett element i taget.' }), JSON.stringify([typical])],
    );
    await stack.sql(
      `insert into content.items (id, course_id, item_type, question_id, topic_ids, created_by)
       select v.id, v.course, v.item_type, $1, array[v.topic], c.created_by
         from (values ($1::text, '${MATRIX_COURSE}', 'examQuestion', '${LIMITS_TOPIC}'), ($2::text, '${COURSE}', 'exercise', '${MATRIX_TOPIC}')) as v(id, course, item_type, topic),
              content.courses c
        where c.id = '${COURSE}'
       on conflict do nothing`,
      [question, exercise],
    );
    await stack.sql(
      `insert into content.item_versions (item_id, version, locale, status, body, author_id, reviewer_id, reviewed_at)
       select v.id, 1, l.locale, 'approved', v.body || jsonb_build_object('markdown', q.stem ->> l.locale) || case when v.id = $2 then jsonb_build_object('stem', q.stem ->> l.locale) else '{}' end,
              q.author_id, '${REVIEWER}', now()
         from content.questions q, unnest(array['en', 'sv']) as l(locale), (values ($1::text, '{}'::jsonb), ($2::text, $3::jsonb)) as v(id, body)
        where q.question_id = $1 and q.version = 1
       on conflict do nothing`,
      [question, exercise, JSON.stringify({ type: 'symbolic', grid, lessonId: NEXT_LESSON, position })],
    );
  }
  await stack.sql(
    `insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count, pass_ratio, selection)
     values ('01JE2EMATR1XT0000000000000', '${MATRIX_COURSE}', 1, $1::jsonb, 900, ${QUESTIONS.length}, 0.5, '{}') on conflict do nothing`,
    [JSON.stringify(MATRIX_EXAM_TITLE)],
  );
  const items = QUESTIONS.flatMap(({ question, exercise }) => [question, exercise]);
  await stack.sql(
    `with jobs as (
       insert into content.publish_jobs (id, item_id, version, requested_by)
       select admin.new_ulid(), id, 1, created_by from content.items i
        where id = any ($1) and not exists (select 1 from content.publish_jobs j where j.item_id = i.id and j.version = 1)
       returning id
     )
     select pgmq.send('content_publish', jsonb_build_object('jobId', id)) from jobs`,
    [items],
  );
  await expect(async () => {
    await postInternal(stack, 'jobs', 'content-publish');
    await pump(stack, ['exams']);
    expect(await stack.sql('select 1 from exams.question_bank where item_id = any ($1) and answer_rule is not null and unpublished_at is null', [items])).toHaveLength(items.length);
  }).toPass(SETTLE);
}
