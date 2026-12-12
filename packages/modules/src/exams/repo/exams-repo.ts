import type { Sql } from '@qmath/events';
import type { CursorKey } from '@qmath/server';
import type { AttemptRow, Grade, Question, TemplateRow } from '../domain/grading.js';

const ATTEMPT_COLUMNS = 'attempt_id, exercise_id, status, correct, score, max_score, feedback, provisional, created_at';

export async function templates(tx: Sql, courseId: string | undefined): Promise<TemplateRow[]> {
  const { rows } = await tx.query<TemplateRow>(
    `select template_id, course_id, title, duration_sec, question_count, premium from exams.templates
      where unpublished_at is null and ($1::text is null or course_id = $1) order by course_id, template_id limit 200`,
    [courseId ?? null],
  );
  return rows;
}

export async function publishedQuestion(tx: Sql, questionId: string): Promise<(Question & { version: number; premium: boolean }) | undefined> {
  const { rows } = await tx.query<Question & { version: number; premium: boolean; tolerance: string | null }>(
    `select type, answer_key as "answerKey", tolerance, units, rubric, version, premium from exams.question_bank
      where question_id = $1 and unpublished_at is null`,
    [questionId],
  );
  const row = rows[0];
  return row && { ...row, tolerance: row.tolerance === null ? null : Number(row.tolerance) };
}

export interface NewAttempt {
  attemptId: string;
  userId: string;
  tenantId: string;
  exerciseId: string;
  questionVersion: number;
  answer: unknown;
  status: 'GRADED' | 'GRADING_DEFERRED' | 'GRADING_AI';
  maxScore: number;
  grade?: Grade;
}

export async function insertAttempt(tx: Sql, a: NewAttempt): Promise<void> {
  await tx.query(
    `insert into exams.exercise_attempts
       (attempt_id, user_id, tenant_id, exercise_id, question_version, answer, status, correct, score, max_score, feedback, graded_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, case when $7 = 'GRADED' then now() end)`,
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
    ],
  );
}

/** ADR-0032: a deferred symbolic check is graded by the `exams_symbolic` consumer. */
export async function enqueueSymbolic(tx: Sql, message: { attemptId: string; userId: string; questionId: string; kind: 'exercise' }): Promise<void> {
  await tx.query(`select pgmq.send('exams_symbolic', $1::jsonb)`, [JSON.stringify(message)]);
}

/** RLS limits the rows to the caller's own; the explicit owner filter keeps a forged cursor inside them too. */
export async function attempts(tx: Sql, userId: string, exerciseId: string, cursor: CursorKey | undefined, limit: number): Promise<AttemptRow[]> {
  const { rows } = await tx.query<AttemptRow>(
    `select ${ATTEMPT_COLUMNS} from exams.exercise_attempts
      where user_id = $1 and exercise_id = $2 and ($3::text is null or attempt_id < $3) order by attempt_id desc limit $4`,
    [userId, exerciseId, typeof cursor?.['id'] === 'string' ? cursor['id'] : null, limit + 1],
  );
  return rows;
}

export async function attempt(tx: Sql, userId: string, attemptId: string): Promise<AttemptRow | undefined> {
  const { rows } = await tx.query<AttemptRow>(
    `select ${ATTEMPT_COLUMNS} from exams.exercise_attempts where user_id = $1 and attempt_id = $2`,
    [userId, attemptId],
  );
  return rows[0];
}

export async function healthProbe(tx: Sql): Promise<void> {
  await tx.query('select 1 from exams.templates limit 1');
}
