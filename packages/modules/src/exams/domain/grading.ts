import type { ExamsComponents } from '@qmath/contracts/api';
import { problems } from '@qmath/server';
import type { AnswerRule, TypicalError } from '../../content/exam-source/index.js';
import type { GradeRequest, GradeVerdict } from '../symbolic/grader.js';

type Schemas = ExamsComponents['schemas'];
export type Locale = 'en' | 'sv';
export type Bilingual = Record<Locale, string>;
export type QuestionType = 'mc' | 'tf' | 'numeric' | 'symbolic' | 'aiGraded';

export interface Question {
  type: QuestionType;
  answerKey: unknown;
  tolerance: number | null;
  units: string | null;
  symbolicForm: string | null;
  rubric: { maxPoints: number }[] | null;
  /** ADR-0064. As secret as the key. */
  answerRule?: AnswerRule | null;
  typicalErrors?: TypicalError[] | null;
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
const MISSING_CONSTANT: Bilingual = { en: 'Almost right: the constant is missing.', sv: 'Nästan rätt: konstanten saknas.' };
const WRONG_SIZE: Bilingual = { en: 'The number of rows or columns is not right.', sv: 'Antalet rader eller kolumner stämmer inte.' };
/** What the grader can say about a wrong answer. */
const REASONS: Record<string, Bilingual> = { WRONG_UNIT, MISSING_CONSTANT, WRONG_SIZE };
const UNREADABLE: Bilingual = { en: 'The answer could not be read.', sv: 'Svaret gick inte att läsa.' };

const invalid = (message: string) => problems.validationFailed([{ path: 'answer', message }]);

export function maxScoreOf(question: Pick<Question, 'type' | 'rubric'>): number {
  return question.type === 'aiGraded' ? (question.rubric ?? []).reduce((sum, step) => sum + step.maxPoints, 0) : 1;
}

/** `{answer}` and nothing else. */
export function parseAnswerBody(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw invalid('Body must be a JSON object');
  const extra = Object.keys(input).filter((name) => name !== 'answer');
  if (extra.length > 0) throw problems.validationFailed(extra.map((path) => ({ path, message: 'Unknown field' })));
  if (!('answer' in input) || input.answer === null || input.answer === undefined) throw invalid('Required');
  return input.answer;
}

/** What the browser measured, as a whole number in 0..max: a value outside is clamped, one that is no number is refused. */
function measured(path: string, value: unknown, max: number): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw problems.validationFailed([{ path, message: 'Must be a number' }]);
  return Math.min(max, Math.max(0, Math.round(value)));
}

/** Strict `AttemptSubmission`: `{answer, draw?, durationSec?, hintsUsed?}`. A missing durationSec or hintsUsed is 0. */
export function parseAttemptBody(input: unknown): { answer: unknown; draw?: string; durationSec: number; hintsUsed: number } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { answer: parseAnswerBody(input), durationSec: 0, hintsUsed: 0 };
  const { draw, durationSec, hintsUsed, ...rest } = input as Record<string, unknown>;
  if (draw !== undefined && typeof draw !== 'string') throw problems.validationFailed([{ path: 'draw', message: 'Must be a string' }]);
  const answer = parseAnswerBody(rest);
  return { answer, ...(draw === undefined ? {} : { draw }), durationSec: measured('durationSec', durationSec, 3600), hintsUsed: measured('hintsUsed', hintsUsed, 3) };
}

/** Strict `AnswerSave`: `{answer, typedAgoMs?}`. */
export function parseAnswerSave(input: unknown): { answer: unknown; typedAgoMs: number } {
  if (typeof input !== 'object' || input === null || !('typedAgoMs' in input)) return { answer: parseAnswerBody(input), typedAgoMs: 0 };
  const { typedAgoMs, ...rest } = input;
  if (!Number.isSafeInteger(typedAgoMs) || (typedAgoMs as number) < 0) {
    throw problems.validationFailed([{ path: 'typedAgoMs', message: 'Must be a non-negative integer' }]);
  }
  return { answer: parseAnswerBody(rest), typedAgoMs: typedAgoMs as number };
}

/**
 * Whether the answer is at most `tolerance` from the key, as written in decimals. Decimals are rounded in binary (0.4 - 0.3 > 0.1),
 * at most 3 epsilon of the larger number in all, so 4 are allowed. numeric_verdict in services/grader/api/grade.py has the same rule,
 * but also takes a difference below 1e-50 as 0, because it calculates expressions.
 */
function isWithinTolerance(value: number, key: number, tolerance: number): boolean {
  const gap = Math.abs(value - key);
  return Number.isFinite(gap) && gap - tolerance <= 4 * Number.EPSILON * Math.max(Math.abs(value), Math.abs(key));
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
      if (chosen.size === key.size && [...chosen].every((id) => key.has(id))) return grade(true);
      return wrong(question.typicalErrors?.find((e) => chosen.has(String(e.answer))));
    }
    case 'tf':
      if (typeof answer !== 'boolean') throw invalid('Must be true or false');
      return grade(answer === question.answerKey);
    case 'numeric': {
      const { value, unit } = typeof answer === 'number' ? { value: answer, unit: undefined } : (answer as { value?: unknown; unit?: unknown });
      if (typeof value !== 'number' || !Number.isFinite(value) || (unit !== undefined && typeof unit !== 'string')) {
        throw invalid('Must be a number or {value, unit}');
      }
      const equals = (key: unknown) => isWithinTolerance(value, Number(key), question.tolerance ?? 0);
      const close = equals(question.answerKey);
      // A typical error is a number in the unit of the question: 981 cm is not the error 981 m.
      if (question.units && unit?.trim() !== question.units) return close ? wrong(undefined, 'WRONG_UNIT') : wrong(undefined);
      return close ? grade(true) : wrong(question.typicalErrors?.find((e) => equals(e.answer)));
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
      // ADR-0047: a final answer the SymPy grader can check goes there first; only a wrong or uncheckable one reaches AI.
      return gradeRequestOf(question, answer) ? 'symbolic' : 'ai';
  }
}

/** A last line that is a relation other than `=`, or more than one value: AI grades it. A decimal comma (2,5) is one value. */
const NOT_ONE_VALUE = /[<>≤≥≠≈±∓]|!=|\\(?:le|ge|leq|geq|ne|neq|lt|gt|approx|pm|mp|lor|land|vee|wedge)\b|,(?!\d)|;|\b(?:or|and|eller|och)\b/i;

/**
 * The SymPy grader request for an answer, or undefined when code cannot check it. A symbolic answer is compared whole.
 * A step-by-step answer is checked by its final answer: the text after the last `=` on its last line, against the
 * question's symbolic form or numeric key, when that line states one value. A free-text key (a proof, a model answer) cannot be checked in code.
 */
export function gradeRequestOf(question: Question, answer: unknown): GradeRequest | undefined {
  if (typeof answer !== 'string') return undefined;
  const { tolerance, units, answerRule, typicalErrors } = question;
  if (question.type === 'symbolic') {
    const key = question.symbolicForm ?? question.answerKey;
    if (typeof key !== 'string' && typeof key !== 'number') return undefined;
    return {
      answer, answerKey: key, tolerance, units,
      ...(answerRule ? { rule: answerRule } : {}),
      ...(typicalErrors ? { typicalErrors: typicalErrors.map((e) => String(e.answer)) } : {}),
    };
  }
  if (question.type !== 'aiGraded') return undefined;
  const key = question.symbolicForm ?? (typeof question.answerKey === 'number' ? question.answerKey : undefined);
  const line = answer.trim().split('\n').at(-1) ?? '';
  // Only a single equality is safe to read: "x >= 3" or "x = 3 or x = 5" must not earn full marks for a key of 3.
  if (NOT_ONE_VALUE.test(line)) return undefined;
  const final = line.slice(line.lastIndexOf('=') + 1).trim();
  if (key === undefined || final === '' || Buffer.byteLength(final, 'utf8') > MAX_EXPRESSION_BYTES) return undefined;
  return { answer: final, answerKey: key, tolerance, units };
}

/** What a grader verdict means for the item: a grade, an unreadable answer (0 points), or AI grading. */
export type Checked =
  | { status: 'GRADED' | 'UNDETERMINED'; grade: Grade }
  | { status: 'AI'; symbolicFinalCorrect?: false };

/** ADR-0047: a correct final answer gets full marks with no AI; a wrong or unreadable one is AI-graded. */
export function settleVerdict(question: Pick<Question, 'type' | 'typicalErrors'>, v: GradeVerdict, maxScore: number): Checked {
  if (question.type === 'aiGraded') {
    if (v.verdict === 'CORRECT') return { status: 'GRADED', grade: { correct: true, score: maxScore, maxScore, feedback: CORRECT } };
    return v.verdict === 'INCORRECT' ? { status: 'AI', symbolicFinalCorrect: false } : { status: 'AI' };
  }
  if (v.verdict === 'UNDETERMINED') return { status: 'UNDETERMINED', grade: { correct: false, score: 0, maxScore, feedback: UNREADABLE } };
  return { status: 'GRADED', grade: v.verdict === 'CORRECT' ? grade(true) : wrong(question.typicalErrors?.[v.matched ?? -1], v.reason) };
}

function grade(correct: boolean): Grade {
  return { correct, score: correct ? 1 : 0, maxScore: 1, feedback: correct ? CORRECT : INCORRECT };
}

/** A wrong answer, with the author's text when it is a typical error, else what the check found. Nothing says which error it was (ADR-0064). */
const wrong = (error: TypicalError | undefined, reason: string | null = null): Grade => ({
  ...grade(false),
  feedback: error?.feedback ?? REASONS[reason ?? ''] ?? INCORRECT,
});

/** The AI's feedback for one item, copied from the grader's feedback file (ADR-0047). Never exported. */
export interface AiFeedback {
  feedback: string;
  steps: Schemas['StepFeedback'][];
}

/** The step-by-step solution source: the authored solution, else the answer key of a question published before it. */
export interface SolutionSource {
  solution: Bilingual | null;
  answerKey: unknown;
  symbolicForm: string | null;
  units: string | null;
}

/**
 * The step-by-step solution shown after every exercise attempt and on the exam review (ADR-0047).
 * shortcut: a question projected before content sent solutions shows its answer key as text; drop the fallback once
 * every published question carries one (content refuses to publish without it).
 */
export function solutionOf(q: SolutionSource, locale: Locale): string {
  if (q.solution) return q.solution[locale];
  if (q.symbolicForm) return q.symbolicForm;
  const key = q.answerKey;
  const text = Array.isArray(key) ? key.join(', ') : typeof key === 'string' ? key : JSON.stringify(key);
  return q.units ? `${text} ${q.units}` : text;
}

/** The AI feedback text and steps, when the item was AI-graded. */
export const aiFeedbackFields = (f: AiFeedback | null) => (f === null ? {} : { feedback: f.feedback, steps: f.steps });

export interface AttemptRow extends Partial<SolutionSource> {
  attempt_id: string;
  exercise_id: string;
  status: Schemas['AttemptStatus'];
  correct: boolean | null;
  score: string | number | null;
  max_score: string | number | null;
  feedback: Bilingual | null;
  ai_feedback: AiFeedback | null;
  created_at: string | Date;
  /** The exercise's premium flag; null without a projection row. */
  premium: boolean | null;
  /** Only an attempt with random numbers has a draw. */
  draw?: string | null;
  stem?: Bilingual | null;
}

/** An attempt with random numbers comes back with its own question. */
export const drawFields = (draw: string | null | undefined, stem: Bilingual | null | undefined, locale: Locale) => (draw && stem ? { draw, stem: stem[locale] } : {});

export const iso = (value: string | Date): string => new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** `entitled`: the caller's premium entitlement now, from exams' own copy. A premium exercise's solution needs it; the attempt stays the student's. */
export function toAttempt(row: AttemptRow, locale: Locale, entitled: boolean): Schemas['Attempt'] {
  return {
    attemptId: row.attempt_id,
    exerciseId: row.exercise_id,
    status: row.status,
    ...(row.correct === null ? {} : { correct: row.correct }),
    ...(row.score === null ? {} : { score: Number(row.score) }),
    ...(row.max_score === null ? {} : { maxScore: Number(row.max_score) }),
    ...(row.feedback === null ? {} : { feedback: row.feedback[locale] }),
    ...aiFeedbackFields(row.ai_feedback),
    // No projection row: no solution, and premium is unknown, so it stays hidden.
    ...(row.answerKey === undefined || row.answerKey === null || (row.premium !== false && !entitled) ? {} : { solution: solutionOf(row as SolutionSource, locale) }),
    ...drawFields(row.draw, row.stem, locale),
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
