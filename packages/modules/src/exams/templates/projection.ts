import type { Sql } from '@qmath/events';
import type { EventData } from '@qmath/contracts/events';
import type { AnswerRule, TypicalError, Variable } from '../../content/exam-source/index.js';
import type { Bilingual, QuestionType } from '../domain/grading.js';
import { KEPT_COLUMNS } from './params.js';
import { parseSelection } from './select.js';
import type { Candidate } from './select.js';

export interface PublishedQuestion {
  /** The exercise or exam question item; its question may back one of each (ADR-0049). */
  itemId: string;
  itemType: 'exercise' | 'examQuestion';
  questionId: string;
  /** An exercise's lesson in this version, for exercise.attempted. */
  lessonId?: string;
  version: number;
  courseId: string;
  type: QuestionType;
  stem: Bilingual;
  answerKey: unknown;
  tolerance?: number;
  units?: string;
  symbolicForm?: string;
  rubric?: { step: string; maxPoints: number }[];
  /** The step-by-step solution, Markdown with LaTeX (ADR-0047). Content requires it to publish. */
  solution?: Bilingual;
  /** Multiple-choice options, the same in every locale; each is its own option ID (F-08). */
  options?: string[];
  /** Random numbers in the stem, key and solution, drawn per attempt (params.ts). Content checked the definition. */
  variables?: Variable[];
  /** When an answer equals the key, and the wrong answers with a text of their own (ADR-0064). Content checked both. */
  answerRule?: AnswerRule;
  typicalErrors?: TypicalError[];
  topicIds: string[];
  premium: boolean;
}

export interface PublishedTemplate {
  templateId: string;
  version: number;
  courseId: string;
  title: Bilingual;
  durationSec: number;
  questionCount: number;
  selection: unknown;
  /** ADR-0045 §3: 0 < passRatio <= 1. */
  passRatio: number;
  premium: boolean;
}

/**
 * Reads one published exercise, exam question or template, answer key included, through the content module's exported
 * interface (README §4.4). `content.published` carries only IDs, and exams never reads content tables. Returns undefined
 * when that exact version is not the one published now; a failure to reach content throws.
 */
export interface ExamContentSource {
  question(itemId: string, version: number): Promise<PublishedQuestion | undefined>;
  template(templateId: string, version: number): Promise<PublishedTemplate | undefined>;
}

// Version guard: only a newer version, or the same version republished after an unpublish, replaces the row.
const NEWER = (t: string) => `${t}.version < excluded.version or (${t}.version = excluded.version and ${t}.unpublished_at is not null)`;

const GRADED = ['exercise', 'examQuestion'];

/**
 * Applies `content.published` for exercises, exam questions and templates; other item types are not the exams module's.
 * Events arrive unordered, so content is asked at apply time: a version it no longer publishes is skipped, and an
 * unpublish that arrived first therefore wins. A content failure throws, so the message is retried.
 */
export async function projectPublished(tx: Sql, data: EventData<'content.published'>, source: ExamContentSource): Promise<void> {
  if (GRADED.includes(data.itemType)) {
    const q = await source.question(data.itemId, data.version);
    if (!q || q.itemId !== data.itemId || q.itemType !== data.itemType || q.version !== data.version) return;
    if (q.variables) await keepFixedQuestion(tx, q);
    await tx.query(
      `insert into exams.question_bank as q (item_id, item_type, question_id, lesson_id, version, course_id, type, stem, answer_key,
         tolerance, units, symbolic_form, rubric, topic_ids, premium, solution, options, variables, answer_rule, typical_errors, published_at, unpublished_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, now(), null)
       on conflict (item_id) do update set question_id = excluded.question_id, lesson_id = excluded.lesson_id,
         version = excluded.version, course_id = excluded.course_id,
         type = excluded.type, stem = excluded.stem, answer_key = excluded.answer_key, tolerance = excluded.tolerance,
         units = excluded.units, symbolic_form = excluded.symbolic_form, rubric = excluded.rubric,
         topic_ids = excluded.topic_ids, premium = excluded.premium, solution = excluded.solution, options = excluded.options, variables = excluded.variables,
         answer_rule = excluded.answer_rule, typical_errors = excluded.typical_errors, published_at = excluded.published_at,
         unpublished_at = null
       where ${NEWER('q')}`,
      [
        q.itemId, q.itemType, q.questionId, q.lessonId ?? null, q.version, q.courseId, q.type, JSON.stringify(q.stem),
        JSON.stringify(q.answerKey), q.tolerance ?? null, q.units ?? null, q.symbolicForm ?? null, q.rubric ? JSON.stringify(q.rubric) : null,
        q.topicIds, q.premium, q.solution ? JSON.stringify(q.solution) : null, q.options ? JSON.stringify(q.options) : null,
        q.variables ? JSON.stringify(q.variables) : null, q.answerRule ? JSON.stringify(q.answerRule) : null,
        q.typicalErrors ? JSON.stringify(q.typicalErrors) : null,
      ],
    );
  } else if (data.itemType === 'examTemplate') {
    const t = await source.template(data.itemId, data.version);
    if (!t || t.templateId !== data.itemId || t.version !== data.version) return;
    await tx.query(
      `insert into exams.templates as t (template_id, version, course_id, title, duration_sec, question_count, selection,
         premium, pass_ratio, unpublished_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, null)
       on conflict (template_id) do update set version = excluded.version, course_id = excluded.course_id,
         title = excluded.title, duration_sec = excluded.duration_sec, question_count = excluded.question_count,
         selection = excluded.selection, premium = excluded.premium, pass_ratio = excluded.pass_ratio, unpublished_at = null
       where ${NEWER('t')}`,
      [
        t.templateId, t.version, t.courseId, JSON.stringify(t.title), t.durationSec, t.questionCount,
        JSON.stringify(parseSelection(t.selection)), t.premium, t.passRatio,
      ],
    );
  }
}

/**
 * Attempts from before exams kept their question (exams LRN-04a, exercises LRN-04c) read the projection. They get a copy
 * of the fixed question they show now, so its first version with variables never reaches them.
 * shortcut: one UPDATE inside the consumer's 4 s limit (1.2 s for 20,000 attempts at one exercise, a timeout at 100,000);
 * copy in batches before an exercise with about 50,000 attempts from before LRN-04c gets variables.
 */
async function keepFixedQuestion(tx: Sql, q: PublishedQuestion): Promise<void> {
  const [table, column, id] = q.itemType === 'exercise' ? ['exercise_attempts', 'exercise_id', q.itemId] : ['attempt_items', 'question_id', q.questionId];
  await tx.query(
    `update exams.${table} i set params = jsonb_build_object(${KEPT_COLUMNS.map((c) => `'${c}', b.${c}`).join(', ')})
       from exams.question_bank b
      where i.${column} = $1 and i.params = '{}' and b.item_id = $2 and b.variables is null`,
    [id, q.itemId],
  );
}

/** Applies `content.unpublished`: hides the item unless a newer version has already been projected. */
export async function projectUnpublished(tx: Sql, data: EventData<'content.unpublished'>): Promise<void> {
  const table = GRADED.includes(data.itemType) ? 'question_bank' : data.itemType === 'examTemplate' ? 'templates' : null;
  if (!table) return;
  const id = table === 'question_bank' ? 'item_id' : 'template_id';
  await tx.query(
    `update exams.${table} set unpublished_at = now() where ${id} = $1 and version <= $2 and unpublished_at is null`,
    [data.itemId, data.version],
  );
}

/**
 * The published exam questions a template of this course may draw from (never exercises, ADR-0049); free templates never
 * draw premium questions.
 */
export async function candidates(tx: Sql, courseId: string, premium: boolean): Promise<Candidate[]> {
  const { rows } = await tx.query<Candidate>(
    `select question_id as "questionId", version, type, topic_ids as "topicIds" from exams.question_bank
      where course_id = $1 and item_type = 'examQuestion' and unpublished_at is null and ($2 or not premium)`,
    [courseId, premium],
  );
  return rows;
}
