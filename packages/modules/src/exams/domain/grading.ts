import type { ExamsComponents } from '@qmath/contracts/api';
import { problems } from '@qmath/server';

type Schemas = ExamsComponents['schemas'];
export type Locale = 'en' | 'sv';
export type Bilingual = Record<Locale, string>;
export type QuestionType = 'mc' | 'tf' | 'numeric' | 'symbolic' | 'aiGraded';

export interface Question {
  type: QuestionType;
  answerKey: unknown;
  tolerance: number | null;
  units: string | null;
  rubric: { maxPoints: number }[] | null;
}

export interface Grade {
  correct: boolean;
  score: number;
  maxScore: number;
  feedback: Bilingual;
}

/** The SymPy grader takes at most 2 KB of input (README §5.3). */
export const MAX_EXPRESSION_BYTES = 2048;
const MAX_FREE_TEXT_CHARS = 8000;

const CORRECT: Bilingual = { en: 'Correct.', sv: 'Rätt.' };
const INCORRECT: Bilingual = { en: 'Not correct.', sv: 'Inte rätt.' };
const WRONG_UNIT: Bilingual = { en: 'Check the unit.', sv: 'Kontrollera enheten.' };

const invalid = (message: string) => problems.validationFailed([{ path: 'answer', message }]);

export function maxScoreOf(question: Question): number {
  return question.type === 'aiGraded' ? (question.rubric ?? []).reduce((sum, step) => sum + step.maxPoints, 0) : 1;
}

/** Strict `AttemptSubmission` / `AnswerSave`: `{answer}` and nothing else. */
export function parseAnswerBody(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw invalid('Body must be a JSON object');
  const extra = Object.keys(input).filter((name) => name !== 'answer');
  if (extra.length > 0) throw problems.validationFailed(extra.map((path) => ({ path, message: 'Unknown field' })));
  if (!('answer' in input) || input.answer === null || input.answer === undefined) throw invalid('Required');
  return input.answer;
}

/** Checks the answer fits the question type; MC, true/false and numeric answers are graded here, in process. */
export function checkAnswer(question: Question, answer: unknown): Grade | 'symbolic' | 'ai' {
  switch (question.type) {
    case 'mc': {
      const picked = typeof answer === 'string' ? [answer] : answer;
      if (!Array.isArray(picked) || picked.length === 0 || !picked.every((id) => typeof id === 'string')) {
        throw invalid('Must be an option ID or a list of option IDs');
      }
      const key = new Set(question.answerKey as string[]);
      const chosen = new Set(picked as string[]);
      return grade(chosen.size === key.size && [...chosen].every((id) => key.has(id)));
    }
    case 'tf':
      if (typeof answer !== 'boolean') throw invalid('Must be true or false');
      return grade(answer === question.answerKey);
    case 'numeric': {
      const { value, unit } = typeof answer === 'number' ? { value: answer, unit: undefined } : (answer as { value?: unknown; unit?: unknown });
      if (typeof value !== 'number' || !Number.isFinite(value) || (unit !== undefined && typeof unit !== 'string')) {
        throw invalid('Must be a number or {value, unit}');
      }
      const close = Math.abs(value - Number(question.answerKey)) <= (question.tolerance ?? 0);
      if (close && question.units && unit?.trim() !== question.units) return { ...grade(false), feedback: WRONG_UNIT };
      return grade(close);
    }
    case 'symbolic':
      if (typeof answer !== 'string' || answer.trim() === '' || Buffer.byteLength(answer, 'utf8') > MAX_EXPRESSION_BYTES) {
        throw invalid(`Must be an expression of at most ${MAX_EXPRESSION_BYTES} bytes`);
      }
      return 'symbolic';
    case 'aiGraded':
      if (typeof answer !== 'string' || answer.trim() === '' || answer.length > MAX_FREE_TEXT_CHARS) {
        throw invalid(`Must be text of at most ${MAX_FREE_TEXT_CHARS} characters`);
      }
      return 'ai';
  }
}

function grade(correct: boolean): Grade {
  return { correct, score: correct ? 1 : 0, maxScore: 1, feedback: correct ? CORRECT : INCORRECT };
}

/** A SymPy grader verdict as a grade, with the unit hint the in-process numeric check gives. */
export const verdictGrade = (correct: boolean, reason: string | null): Grade =>
  reason === 'WRONG_UNIT' ? { ...grade(false), feedback: WRONG_UNIT } : grade(correct);

export interface AttemptRow {
  attempt_id: string;
  exercise_id: string;
  status: Schemas['AttemptStatus'];
  correct: boolean | null;
  score: string | number | null;
  max_score: string | number | null;
  feedback: Bilingual | null;
  provisional: boolean | null;
  created_at: string | Date;
}

export const iso = (value: string | Date): string => new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');

export function toAttempt(row: AttemptRow, locale: Locale): Schemas['Attempt'] {
  return {
    attemptId: row.attempt_id,
    exerciseId: row.exercise_id,
    status: row.status,
    ...(row.correct === null ? {} : { correct: row.correct }),
    ...(row.score === null ? {} : { score: Number(row.score) }),
    ...(row.max_score === null ? {} : { maxScore: Number(row.max_score) }),
    ...(row.feedback === null ? {} : { feedback: row.feedback[locale] }),
    ...(row.provisional === null ? {} : { provisional: row.provisional }),
    submittedAt: iso(row.created_at),
  };
}

export interface TemplateRow {
  template_id: string;
  course_id: string;
  title: Bilingual;
  duration_sec: number;
  question_count: number;
  premium: boolean;
  pass_ratio: string | number | null;
}

export const toTemplate = (row: TemplateRow, locale: Locale): Schemas['ExamTemplate'] => ({
  templateId: row.template_id,
  courseId: row.course_id,
  title: row.title[locale],
  durationSec: row.duration_sec,
  questionCount: row.question_count,
  ...(row.pass_ratio === null ? {} : { passRatio: Number(row.pass_ratio) }),
  premium: row.premium,
});
