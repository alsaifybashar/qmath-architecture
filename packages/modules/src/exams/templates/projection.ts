import type { Sql } from '@qmath/events';
import type { EventData } from '@qmath/contracts/events';
import type { Bilingual, QuestionType } from '../domain/grading.js';
import { parseSelection } from './select.js';
import type { Candidate } from './select.js';

export interface PublishedQuestion {
  questionId: string;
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
 * Reads one published exam item, answer key included, through the content module's exported interface (README §4.4).
 * `content.published` carries only IDs, and exams never reads content tables. Returns undefined when that exact
 * version is not the one published now; a failure to reach content throws.
 */
export interface ExamContentSource {
  question(questionId: string, version: number): Promise<PublishedQuestion | undefined>;
  template(templateId: string, version: number): Promise<PublishedTemplate | undefined>;
}

// Version guard: only a newer version, or the same version republished after an unpublish, replaces the row.
const NEWER = (t: string) => `${t}.version < excluded.version or (${t}.version = excluded.version and ${t}.unpublished_at is not null)`;

/**
 * Applies `content.published` for exam questions and templates; other item types are not the exams module's.
 * Events arrive unordered, so content is asked at apply time: a version it no longer publishes is skipped, and an
 * unpublish that arrived first therefore wins. A content failure throws, so the message is retried.
 */
export async function projectPublished(tx: Sql, data: EventData<'content.published'>, source: ExamContentSource): Promise<void> {
  if (data.itemType === 'examQuestion') {
    const q = await source.question(data.itemId, data.version);
    if (!q || q.questionId !== data.itemId || q.version !== data.version) return;
    await tx.query(
      `insert into exams.question_bank as q (question_id, version, course_id, type, stem, answer_key, tolerance, units,
         symbolic_form, rubric, topic_ids, premium, solution, published_at, unpublished_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now(), null)
       on conflict (question_id) do update set version = excluded.version, course_id = excluded.course_id,
         type = excluded.type, stem = excluded.stem, answer_key = excluded.answer_key, tolerance = excluded.tolerance,
         units = excluded.units, symbolic_form = excluded.symbolic_form, rubric = excluded.rubric,
         topic_ids = excluded.topic_ids, premium = excluded.premium, solution = excluded.solution, published_at = excluded.published_at,
         unpublished_at = null
       where ${NEWER('q')}`,
      [
        q.questionId, q.version, q.courseId, q.type, JSON.stringify(q.stem), JSON.stringify(q.answerKey),
        q.tolerance ?? null, q.units ?? null, q.symbolicForm ?? null, q.rubric ? JSON.stringify(q.rubric) : null,
        q.topicIds, q.premium, q.solution ? JSON.stringify(q.solution) : null,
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

/** Applies `content.unpublished`: hides the item unless a newer version has already been projected. */
export async function projectUnpublished(tx: Sql, data: EventData<'content.unpublished'>): Promise<void> {
  const table = data.itemType === 'examQuestion' ? 'question_bank' : data.itemType === 'examTemplate' ? 'templates' : null;
  if (!table) return;
  const id = table === 'question_bank' ? 'question_id' : 'template_id';
  await tx.query(
    `update exams.${table} set unpublished_at = now() where ${id} = $1 and version <= $2 and unpublished_at is null`,
    [data.itemId, data.version],
  );
}

/** The published questions a template of this course may draw from; free templates never draw premium questions. */
export async function candidates(tx: Sql, courseId: string, premium: boolean): Promise<Candidate[]> {
  const { rows } = await tx.query<Candidate>(
    `select question_id as "questionId", version, type, topic_ids as "topicIds" from exams.question_bank
      where course_id = $1 and unpublished_at is null and ($2 or not premium)`,
    [courseId, premium],
  );
  return rows;
}
