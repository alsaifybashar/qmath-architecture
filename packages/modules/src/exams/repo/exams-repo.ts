import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import type { DetailType, EventData } from '@qmath/contracts/events';
import type { CursorKey } from '@qmath/server';
import type { AnswerRule, TypicalError, Variable, VariableQuestion } from '../../content/exam-source/index.js';
import { DEFAULT_PASS_RATIO, summarizeAttempt } from '../domain/exam.js';
import { emitExams } from '../events/producers.js';
import type { AttemptSummary, ExamItemRow, ExamMode, ExamRow, ItemGrade, ItemStatus } from '../domain/exam.js';
import type { AiFeedback, AttemptRow, Bilingual, Grade, Question, SolutionSource, TemplateRow } from '../domain/grading.js';

/** An attempt's draw as the API names it: the version of its question and the number of the draw; null without random numbers. */
const DRAW = "x.question_version || '.' || x.draw";
/** An exercise attempt with the solution of its question, and the text when that has random numbers. */
const ATTEMPT_COLUMNS = `x.attempt_id, x.exercise_id, x.status, x.correct, x.score, x.max_score, x.feedback, x.ai_feedback, x.created_at,
  q.solution, q.answer_key as "answerKey", q.symbolic_form as "symbolicForm", q.units, b.premium,
  ${DRAW} as draw, q.stem`;
/**
 * The question that an attempt kept. One kept before LRN-71 had neither a rule nor typical errors, and must not take those of
 * a later version: they belong to another key. An attempt without a kept question follows the projection.
 */
const kept = (row: string) => `case when ${row}.params = '{}' then ${row}.params else '{"answer_rule": null, "typical_errors": null}'::jsonb || ${row}.params end`;
/** The question as this attempt has it, like EXAM_ROW; topics, lesson and premium come from `b`. */
export const EXERCISE_ROW = `exams.question_bank b on b.item_id = x.exercise_id cross join lateral jsonb_populate_record(b, ${kept('x')}) q`;
const ATTEMPTS = `exams.exercise_attempts x left join ${EXERCISE_ROW}`;
/** Grading messages carry the question ID; an exercise attempt maps `$3` back to the items of that question (ADR-0049). */
export const EXERCISE_OF = 'select item_id from exams.question_bank where question_id = $3';
/** A question may also back an exercise (ADR-0049): exam items join only its exam question row. */
const EXAM_BANK = "exams.question_bank b on b.question_id = i.question_id and b.item_type = 'examQuestion'";
/** The question as this attempt has it: the columns kept in `params` (drawParams) replace the projection's. */
export const EXAM_ROW = `join ${EXAM_BANK} cross join lateral jsonb_populate_record(b, ${kept('i')}) q`;

export async function templates(tx: Sql, courseId: string | undefined): Promise<TemplateRow[]> {
  const { rows } = await tx.query<TemplateRow>(
    `select template_id, course_id, title, duration_sec, question_count, premium, pass_ratio from exams.templates
      where unpublished_at is null and ($1::text is null or course_id = $1) order by course_id, template_id limit 200`,
    [courseId ?? null],
  );
  return rows;
}

type BankQuestion = Pick<ExamItemRow, 'question_id' | 'type' | 'stem' | 'options'> & Pick<Question, 'rubric' | 'units'> & VariableQuestion & { version: number; variables: Variable[] | null; answer_rule: AnswerRule | null; typical_errors: TypicalError[] | null };
export type PublishedExercise = BankQuestion & { item_id: string; premium: boolean; lastDraw: number | null; lastStem: Bilingual | null };

/** The published exercise items, in the order of `ids`, with the student's newest draw of each. An exam question is never practised as one (ADR-0049). */
export async function publishedExercises(tx: Sql, userId: string, ids: readonly string[]): Promise<PublishedExercise[]> {
  const { rows } = await tx.query<PublishedExercise>(
    `select q.item_id, q.premium, ${BANK_COLUMNS}, l.draw as "lastDraw", l.stem as "lastStem"
       from exams.question_bank q
       left join lateral (select x.draw, x.params -> 'stem' as stem from exams.exercise_attempts x
                           where x.user_id = $1 and x.exercise_id = q.item_id and x.draw is not null
                           order by x.draw desc, x.question_version desc limit 1) l on true
      where q.item_id = any($2::text[]) and q.item_type = 'exercise' and q.unpublished_at is null
      order by array_position($2::text[], q.item_id)`,
    [userId, ids],
  );
  return rows;
}

/** What an attempt answers: the question as `params`, its version, and the number of the draw when it has random numbers. */
export interface AskedQuestion {
  version: number;
  draw: number | null;
  params: { stem: Bilingual };
}

/** The question of an earlier attempt of this student with this draw. */
export async function drawnBefore(tx: Sql, userId: string, exerciseId: string, draw: string): Promise<AskedQuestion | undefined> {
  const { rows } = await tx.query<AskedQuestion>(
    `select x.question_version as version, x.draw, x.params from exams.exercise_attempts x
      where x.user_id = $1 and x.exercise_id = $2 and ${DRAW} = $3 order by x.attempt_id limit 1`,
    [userId, exerciseId, draw],
  );
  return rows[0];
}

/** The columns kept in `params`, in the names that grading uses. A question never changes its type. */
export function questionOf(type: Question['type'], params: object): Question & SolutionSource {
  const { answer_key: answerKey, symbolic_form: symbolicForm, answer_rule: answerRule = null, typical_errors: typicalErrors = null, ...q } = params as BankQuestion;
  return { ...q, type, answerKey, symbolicForm, answerRule, typicalErrors, tolerance: q.tolerance === null ? null : Number(q.tolerance) };
}

/** Premium from exams' own copy of `subscription.changed`, never `qm:tier` (CLAUDE.md §2.6). */
export async function hasPremium(tx: Sql, userId: string): Promise<boolean> {
  const { rows } = await tx.query(
    `select 1 from exams.entitlements where user_id = $1 and tier = 'premium' and status in ('active', 'trialing', 'past_due')`,
    [userId],
  );
  return rows.length > 0;
}

/** What `drawParams` reads of `exams.question_bank q`. */
const BANK_COLUMNS = 'q.question_id, q.version, q.type, q.stem, q.options, q.rubric, q.answer_key, q.symbolic_form, q.solution, q.tolerance, q.units, q.variables, q.answer_rule, q.typical_errors';
const numericTolerance = <T extends { tolerance: string | null }>(row: T) => ({ ...row, tolerance: row.tolerance === null ? null : Number(row.tolerance) });
/** All that grading reads of a question `q`, in the names of `Question`. Postgres gives `tolerance` as text. */
export const QUESTION_KEY = `q.type, q.answer_key as "answerKey", q.tolerance::text as tolerance, q.units, q.symbolic_form as "symbolicForm", q.rubric,
  q.answer_rule as "answerRule", q.typical_errors as "typicalErrors"`;

export interface NewAttempt {
  attemptId: string;
  userId: string;
  tenantId: string;
  exerciseId: string;
  questionVersion: number;
  answer: unknown;
  status: 'GRADED' | 'UNDETERMINED' | 'GRADING_DEFERRED' | 'GRADING_AI';
  maxScore: number;
  grade?: Grade;
  draw: number | null;
  params: object;
  /** Measured by the browser and clamped by the route; 0 is not measured. */
  durationSec: number;
  hintsUsed: number;
}

export async function insertAttempt(tx: Sql, a: NewAttempt): Promise<void> {
  await tx.query(
    `insert into exams.exercise_attempts
       (attempt_id, user_id, tenant_id, exercise_id, question_version, answer, status, correct, score, max_score, feedback, draw, params, duration_sec, hints_used, graded_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, case when $7 in ('GRADED', 'UNDETERMINED') then now() end)`,
    [
      a.attemptId,
      a.userId,
      a.tenantId,
      a.exerciseId,
      a.questionVersion,
      JSON.stringify(a.answer),
      a.status,
      a.grade?.correct ?? null,
      a.grade?.score ?? null,
      a.maxScore,
      a.grade ? JSON.stringify(a.grade.feedback) : null,
      a.draw,
      JSON.stringify(a.params),
      a.durationSec,
      a.hintsUsed,
    ],
  );
}

/**
 * `exercise.attempted` for an attempt that has just turned GRADED or UNDETERMINED (0 points, ADR-0047). Call it once, in the
 * transaction whose state change made it final, and only when that change matched a row (ADR-0010). NOT_GRADED never
 * emits: it is our outage, not the student's answer. An exercise without a lesson (not possible through the CMS) emits nothing.
 * The event time is when the student answered, so a late AI grade still credits the day of the attempt.
 */
export async function emitExerciseAttempted(tx: Sql, attemptId: string, gradingMode: 'auto' | 'symbolic' | 'ai', ctx: EnvelopeContext): Promise<void> {
  const { rows } = await tx.query<{
    user_id: string; exercise_id: string; lesson_id: string | null; topic_ids: string[]; type: string;
    correct: boolean; score: number; max_score: number; attempt_no: number; created_at: Date; duration_sec: number; hints_used: number;
  }>(
    `select x.user_id, x.exercise_id, q.lesson_id, q.topic_ids, q.type, x.correct, x.score::float8 as score, x.max_score::float8 as max_score, x.created_at, x.duration_sec, x.hints_used,
            (select count(*)::int from exams.exercise_attempts p where p.user_id = x.user_id and p.exercise_id = x.exercise_id
                and p.created_at <= x.created_at) as attempt_no
       from exams.exercise_attempts x join exams.question_bank q on q.item_id = x.exercise_id
      where x.attempt_id = $1 and x.status in ('GRADED', 'UNDETERMINED')`,
    [attemptId],
  );
  const a = rows[0];
  if (!a?.lesson_id) return;
  await emitExams(
    tx,
    'exercise.attempted',
    {
      userId: a.user_id,
      exerciseId: a.exercise_id,
      lessonId: a.lesson_id,
      topicIds: a.topic_ids,
      attemptNo: a.attempt_no,
      answerType: a.type,
      gradingMode,
      correct: a.correct,
      score: a.score,
      maxScore: a.max_score,
      durationSec: a.duration_sec,
      hintsUsed: a.hints_used,
    },
    { ...ctx, occurredAt: a.created_at },
  );
}

/** ADR-0032: a deferred symbolic check is graded by the `exams_symbolic` consumer. */
export async function enqueueSymbolic(
  tx: Sql,
  message: { attemptId: string; userId: string; questionId: string; kind: 'exam' | 'exercise'; correlationId: string },
): Promise<void> {
  await tx.query(`select pgmq.send('exams_symbolic', $1::jsonb)`, [JSON.stringify(message)]);
}

/** RLS limits the rows to the caller's own; the explicit owner filter keeps a forged cursor inside them too. */
export async function attempts(tx: Sql, userId: string, exerciseId: string, cursor: CursorKey | undefined, limit: number): Promise<AttemptRow[]> {
  const { rows } = await tx.query<AttemptRow>(
    `select ${ATTEMPT_COLUMNS} from ${ATTEMPTS}
      where x.user_id = $1 and x.exercise_id = $2 and ($3::text is null or x.attempt_id < $3) order by x.attempt_id desc limit $4`,
    [userId, exerciseId, typeof cursor?.['id'] === 'string' ? cursor['id'] : null, limit + 1],
  );
  return rows;
}

/** The caller's latest attempt per published exercise of the lesson, paged by exercise; premium ones only with `premium`. */
export async function latestLessonAttempts(
  tx: Sql, userId: string, lessonId: string, premium: boolean, cursor: CursorKey | undefined, limit: number,
): Promise<AttemptRow[]> {
  const { rows } = await tx.query<AttemptRow>(
    `select ${ATTEMPT_COLUMNS} from exams.question_bank b
      cross join lateral (select * from exams.exercise_attempts a where a.user_id = $1 and a.exercise_id = b.item_id
                           order by a.attempt_id desc limit 1) x
      cross join lateral jsonb_populate_record(b, x.params) q
      where b.lesson_id = $2 and b.item_type = 'exercise' and b.unpublished_at is null and ($3::boolean or not b.premium)
        and ($4::text is null or b.item_id > $4) order by b.item_id limit $5`,
    [userId, lessonId, premium, typeof cursor?.['id'] === 'string' ? cursor['id'] : null, limit + 1],
  );
  return rows;
}

/** The student can open exercise `b` now; `$2` says whether they have premium. */
export const CAN_OPEN = "(b.item_type = 'exercise' and b.unpublished_at is null and ($2::boolean or not b.premium))";
/**
 * Attempt `x` on exercise `b` is an open mistake of student `$1`: a wrong answer that no newer verdict on the same exercise
 * follows. An answer that waits for its grade, or never got one, does not take a mistake away.
 */
export const OPEN_MISTAKE = `x.user_id = $1 and x.correct = false and ${CAN_OPEN}
        and not exists (select 1 from exams.exercise_attempts n where n.user_id = $1 and n.exercise_id = x.exercise_id
                           and n.attempt_id > x.attempt_id and n.correct is not null)`;

/** The student's open mistakes, newest first. */
export async function mistakes(tx: Sql, userId: string, premium: boolean, cursor: CursorKey | undefined, limit: number): Promise<(AttemptRow & { topic_ids: string[] })[]> {
  const { rows } = await tx.query<AttemptRow & { topic_ids: string[] }>(
    `select ${ATTEMPT_COLUMNS}, b.topic_ids from exams.exercise_attempts x join ${EXERCISE_ROW}
      where ${OPEN_MISTAKE} and ($3::text is null or x.attempt_id < $3)
      order by x.attempt_id desc limit $4`,
    [userId, premium, typeof cursor?.['id'] === 'string' ? cursor['id'] : null, limit + 1],
  );
  return rows;
}

export async function attempt(tx: Sql, userId: string, attemptId: string): Promise<AttemptRow | undefined> {
  const { rows } = await tx.query<AttemptRow>(
    `select ${ATTEMPT_COLUMNS} from ${ATTEMPTS} where x.user_id = $1 and x.attempt_id = $2`,
    [userId, attemptId],
  );
  return rows[0];
}

export async function template(tx: Sql, templateId: string) {
  const { rows } = await tx.query<{
    course_id: string; duration_sec: number; question_count: number; premium: boolean; selection: unknown; pass_ratio: string | null;
  }>(
    `select course_id, duration_sec, question_count, premium, selection, pass_ratio from exams.templates
      where template_id = $1 and unpublished_at is null`,
    [templateId],
  );
  return rows[0];
}

/** The drawn questions, answer data included, in the order of `questionIds`. */
export async function questionsByIds(tx: Sql, questionIds: readonly string[]) {
  const { rows } = await tx.query<BankQuestion>(
    `select ${BANK_COLUMNS}
       from unnest($1::text[]) with ordinality d(id, ord)
       join exams.question_bank q on q.question_id = d.id and q.item_type = 'examQuestion' order by d.ord`,
    [questionIds],
  );
  return rows;
}

export interface NewExam {
  attemptId: string;
  userId: string;
  tenantId: string;
  templateId: string;
  mode: ExamMode;
  seed: string;
  deadline: string;
  items: { questionId: string; version: number; maxScore: number; params: object }[];
}

export async function insertExam(tx: Sql, e: NewExam): Promise<void> {
  await tx.query(
    `insert into exams.attempts (attempt_id, user_id, tenant_id, template_id, mode, seed, deadline) values ($1, $2, $3, $4, $5, $6, $7)`,
    [e.attemptId, e.userId, e.tenantId, e.templateId, e.mode, e.seed, e.deadline],
  );
  await tx.query(
    `insert into exams.attempt_items (attempt_id, question_id, user_id, tenant_id, question_version, position, max_score, params)
     select $1, q.id, $2, $3, q.version, q.ord - 1, q.max, q.params
       from unnest($4::text[], $5::int[], $6::numeric[], $7::jsonb[]) with ordinality q(id, version, max, params, ord)`,
    [
      e.attemptId, e.userId, e.tenantId, e.items.map((i) => i.questionId), e.items.map((i) => i.version), e.items.map((i) => i.maxScore),
      e.items.map((i) => JSON.stringify(i.params)),
    ],
  );
}

const EXAM_COLUMNS = 'attempt_id, template_id, mode, status, grading_status, score, max_score, passed, deadline, created_at, submitted_at';

export async function exams(tx: Sql, userId: string, cursor: CursorKey | undefined, limit: number): Promise<ExamRow[]> {
  const { rows } = await tx.query<ExamRow>(
    `select ${EXAM_COLUMNS} from exams.attempts
      where user_id = $1 and ($2::text is null or attempt_id < $2) order by attempt_id desc limit $3`,
    [userId, typeof cursor?.['id'] === 'string' ? cursor['id'] : null, limit + 1],
  );
  return rows;
}

export async function exam(tx: Sql, userId: string, attemptId: string): Promise<ExamRow | undefined> {
  const { rows } = await tx.query<ExamRow>(`select ${EXAM_COLUMNS} from exams.attempts where user_id = $1 and attempt_id = $2`, [userId, attemptId]);
  return rows[0];
}

export async function examItems(tx: Sql, userId: string, attemptId: string): Promise<(ExamItemRow & { premium: boolean })[]> {
  const { rows } = await tx.query<ExamItemRow & { premium: boolean }>(
    `select i.question_id, q.type, q.stem, q.options, q.answer_rule, q.answer_key, i.max_score, i.answer, i.status, i.score, i.feedback, i.ai_feedback, q.premium
       from exams.attempt_items i ${EXAM_ROW}
      where i.user_id = $1 and i.attempt_id = $2 order by i.position`,
    [userId, attemptId],
  );
  return rows;
}

/** Each item's solution, the student's answer and the AI step feedback, for the review of a submitted attempt. */
export async function reviewItems(tx: Sql, userId: string, attemptId: string) {
  const { rows } = await tx.query<SolutionSource & { question_id: string; answer: unknown; ai_feedback: AiFeedback | null; premium: boolean }>(
    `select i.question_id, i.answer, i.ai_feedback, q.solution, q.answer_key as "answerKey", q.symbolic_form as "symbolicForm", q.units, q.premium
       from exams.attempt_items i ${EXAM_ROW}
      where i.user_id = $1 and i.attempt_id = $2 order by i.position`,
    [userId, attemptId],
  );
  return rows;
}

/** The item with its attempt's state and its answer key, for autosave validation. */
export async function itemForSave(tx: Sql, userId: string, attemptId: string, questionId: string) {
  const { rows } = await tx.query<Question & Pick<ExamRow, 'status' | 'deadline'> & { tolerance: string | null }>(
    `select a.status, a.deadline, ${QUESTION_KEY}
       from exams.attempt_items i join exams.attempts a on a.attempt_id = i.attempt_id ${EXAM_ROW}
      where i.user_id = $1 and i.attempt_id = $2 and i.question_id = $3`,
    [userId, attemptId, questionId],
  );
  return rows[0] && numericTolerance(rows[0]);
}

/**
 * Saves the answer unless a different one typed later is stored; returns that one instead. `answered_at` is when the
 * answer was typed, by the database clock. The same answer again always counts as saved: a retry may arrive faster than
 * the first request, whose response was lost, and so look older.
 */
export async function saveAnswer(tx: Sql, userId: string, attemptId: string, questionId: string, answer: unknown, typedAgoMs: number): Promise<{ answer: unknown } | undefined> {
  const saved = await tx.query(
    `update exams.attempt_items i set answer = $4, answered_at = greatest(i.answered_at, t.typed_at)
       from (select now() - least($5::float8 * interval '1 millisecond', now() - created_at) as typed_at
               from exams.attempts where user_id = $1 and attempt_id = $2) t
      where i.user_id = $1 and i.attempt_id = $2 and i.question_id = $3
        and (i.answered_at is null or i.answered_at <= t.typed_at or i.answer = $4::jsonb)
      returning i.question_id`,
    [userId, attemptId, questionId, JSON.stringify(answer), typedAgoMs],
  );
  if (saved.rows.length > 0) return undefined;
  const { rows } = await tx.query<{ answer: unknown }>(
    'select answer from exams.attempt_items where user_id = $1 and attempt_id = $2 and question_id = $3',
    [userId, attemptId, questionId],
  );
  return rows[0];
}

/** The conditional ACTIVE -> SUBMITTED update shared by manual, lazy and auto submit. Undefined when it was not ACTIVE. */
export async function closeExam(tx: Sql, userId: string, attemptId: string, submittedAt: string) {
  const { rows } = await tx.query<Pick<ExamRow, 'template_id' | 'created_at'>>(
    `update exams.attempts set status = 'SUBMITTED', submitted_at = $3 where user_id = $1 and attempt_id = $2 and status = 'ACTIVE'
     returning template_id, created_at`,
    [userId, attemptId, submittedAt],
  );
  return rows[0];
}

export async function itemsToGrade(tx: Sql, userId: string, attemptId: string) {
  const { rows } = await tx.query<Question & { question_id: string; answer: unknown; tolerance: string | null }>(
    `select i.question_id, i.answer, ${QUESTION_KEY}
       from exams.attempt_items i ${EXAM_ROW} where i.user_id = $1 and i.attempt_id = $2`,
    [userId, attemptId],
  );
  return rows.map(numericTolerance);
}

export async function saveGrades(tx: Sql, userId: string, attemptId: string, grades: (ItemGrade & { questionId: string })[]): Promise<void> {
  await tx.query(
    `update exams.attempt_items i set status = g.status, score = g.score, feedback = g.feedback,
            graded_at = case when g.status = 'GRADED' then now() end
       from unnest($3::text[], $4::text[], $5::numeric[], $6::jsonb[]) g(question_id, status, score, feedback)
      where i.user_id = $1 and i.attempt_id = $2 and i.question_id = g.question_id`,
    [
      userId,
      attemptId,
      grades.map((g) => g.questionId),
      grades.map((g) => g.status),
      grades.map((g) => g.score),
      grades.map((g) => (g.feedback === null ? null : JSON.stringify(g.feedback satisfies Bilingual))),
    ],
  );
}

/**
 * Recomputes the attempt from its items and writes exam.graded to the outbox in the caller's transaction (ADR-0010):
 * at submit and after every later grade (AI, symbolic). The attempt row is locked so attemptNo and the totals
 * cannot race a concurrent grade. Score and pass are stored only once final.
 */
export async function finalizeAttempt(tx: Sql, userId: string, attemptId: string, ctx: EnvelopeContext): Promise<AttemptSummary | undefined> {
  const attempt = (
    await tx.query<{
      template_id: string | null; course_id: string | null; mode: ExamMode; created_at: Date; submitted_at: Date | null;
      graded_at: Date | null; score: string | null; passed: boolean | null; pass_ratio: string | null;
    }>(
      `select a.template_id, t.course_id, t.pass_ratio, a.mode, a.created_at, a.submitted_at, a.graded_at, a.score, a.passed from exams.attempts a
         left join exams.templates t on t.template_id = a.template_id
        where a.user_id = $1 and a.attempt_id = $2 and a.status = 'SUBMITTED' for update of a`,
      [userId, attemptId],
    )
  ).rows[0];
  if (attempt === undefined) return undefined;
  const { rows: items } = await tx.query<{ status: ItemStatus | null; score: string | null; max_score: string | null; topic_ids: string[] | null }>(
    `select i.status, i.score, i.max_score, b.topic_ids from exams.attempt_items i
       left join ${EXAM_BANK} where i.user_id = $1 and i.attempt_id = $2`,
    [userId, attemptId],
  );
  const summary = summarizeAttempt(
    items.map((i) => ({
      status: i.status,
      score: i.score === null ? null : Number(i.score),
      maxScore: Number(i.max_score ?? 0),
      topicIds: i.topic_ids ?? [],
    })),
    attempt.pass_ratio === null ? DEFAULT_PASS_RATIO : Number(attempt.pass_ratio),
  );
  const practice = attempt.mode === 'adaptive';
  // The result shows a score once COMPLETE; graded_at marks that exam.graded went out with final=true.
  await tx.query(
    `update exams.attempts set grading_status = $3, max_score = $4,
            score = case when $3 = 'COMPLETE' then $6::numeric end, passed = case when $3 = 'COMPLETE' then $7::boolean end,
            graded_at = case when $5::boolean then coalesce(graded_at, now()) end
      where user_id = $1 and attempt_id = $2`,
    // A practice attempt (mode adaptive) has no pass mark and never reaches an exam result: no exam.graded below.
    [userId, attemptId, summary.gradingStatus, summary.maxScore, summary.final, summary.score, practice ? null : summary.passed],
  );
  if (practice) return summary;
  // A second final with the same result would make consumers count or notify twice; a changed result is a regrade.
  const unchanged = attempt.graded_at !== null && Number(attempt.score) === summary.score && attempt.passed === summary.passed;
  if (summary.final && unchanged) return summary;
  // exam.graded needs a template. No attempt starts without one (ADR-0055).
  if (attempt.template_id === null || attempt.course_id === null) return summary;
  const { rows } = await tx.query<{ n: number }>(
    // Compared in SQL: a JS Date drops the microseconds and the attempt would not count itself.
    `select count(*)::int as n from exams.attempts o join exams.attempts a on a.user_id = $1 and a.attempt_id = $3
      where o.user_id = $1 and o.template_id = $2 and o.mode = 'timed' and (o.created_at, o.attempt_id) <= (a.created_at, a.attempt_id)`,
    [userId, attempt.template_id, attemptId],
  );
  const end = attempt.submitted_at ?? attempt.created_at;
  await writeOutbox(
    tx,
    'exams',
    buildEnvelope(
      'exams',
      'exam.graded',
      {
        userId,
        attemptId,
        templateId: attempt.template_id,
        courseId: attempt.course_id,
        score: summary.score,
        maxScore: summary.maxScore,
        passed: summary.passed,
        durationSec: Math.max(0, Math.round((new Date(end).getTime() - new Date(attempt.created_at).getTime()) / 1000)),
        attemptNo: rows[0]?.n ?? 1,
        final: summary.final,
        perTopic: summary.perTopic,
      },
      ctx,
    ),
  );
  return summary;
}

/** ADR-0010: call inside the transaction of the state change the event reports. */
export function emit<K extends Extract<DetailType, 'exam.started' | 'exam.submitted'>>(tx: Sql, detailType: K, data: EventData<K>, correlationId: string) {
  return writeOutbox(tx, 'exams', buildEnvelope('exams', detailType, data, { correlationId }));
}

export async function healthProbe(tx: Sql): Promise<void> {
  await tx.query('select 1 from exams.templates limit 1');
}
