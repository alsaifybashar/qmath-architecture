import type { ExamsComponents } from '@qmath/contracts/api';
import { problems } from '@qmath/server';
import { checkAnswer, iso } from './grading.js';
import type { Bilingual, Locale, Question, QuestionType } from './grading.js';

type Schemas = ExamsComponents['schemas'];
export type ItemStatus = Schemas['ItemStatus'];
export type GradingStatus = Schemas['GradingStatus'];
export type ExamMode = Schemas['ExamMode'];

/** Answers save until `deadline + 15 s`; after that the attempt is submitted (README §5.3). */
export const GRACE_MS = 15_000;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Strict `ExamStart`. */
export function parseExamStart(input: unknown): { mode: ExamMode; templateId: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw problems.validationFailed([{ path: '', message: 'Body must be a JSON object' }]);
  }
  const body = input as Record<string, unknown>;
  const errors = Object.keys(body)
    .filter((name) => !['mode', 'templateId', 'practiceSet'].includes(name))
    .map((path) => ({ path, message: 'Unknown field' }));
  if (body['mode'] !== 'timed' && body['mode'] !== 'adaptive') errors.push({ path: 'mode', message: 'Must be timed or adaptive' });
  // shortcut: practice-set exams need a duration rule and an exam.started without templateId; add them in EXM-02c.
  if ('practiceSet' in body) errors.push({ path: 'practiceSet', message: 'Practice-set exams are not available yet' });
  else if (typeof body['templateId'] !== 'string' || !ULID.test(body['templateId'])) errors.push({ path: 'templateId', message: 'Must be a ULID' });
  if (errors.length > 0) throw problems.validationFailed(errors);
  return { mode: body['mode'] as ExamMode, templateId: body['templateId'] as string };
}

export interface ItemGrade {
  status: ItemStatus;
  score: number | null;
  feedback: Bilingual | null;
}

/** Grades one exam item at submit: auto types in process, symbolic and AI types stay pending. */
export function gradeItem(question: Question, answer: unknown): ItemGrade {
  if (answer === null || answer === undefined) return { status: 'GRADED', score: 0, feedback: null };
  let outcome: ReturnType<typeof checkAnswer>;
  try {
    outcome = checkAnswer(question, answer);
  } catch {
    return { status: 'UNDETERMINED', score: null, feedback: null };
  }
  if (outcome === 'symbolic') return { status: 'PENDING_SYMBOLIC', score: null, feedback: null };
  if (outcome === 'ai') return { status: 'GRADING_AI', score: null, feedback: null };
  return { status: 'GRADED', score: outcome.score, feedback: outcome.feedback };
}

/** ADR-0032: PARTIAL while any symbolic item is pending. */
export function gradingStatusOf(statuses: readonly (ItemStatus | null)[]): GradingStatus {
  if (statuses.includes('PENDING_SYMBOLIC')) return 'PARTIAL';
  if (statuses.includes('GRADING_AI')) return 'GRADING_AI';
  return statuses.includes('PENDING_AI') ? 'PENDING_AI' : 'COMPLETE';
}

/**
 * The pass mark of an attempt without a template (practice sets, EXM-02c). A template attempt uses the template's own
 * `pass_ratio` (ADR-0045 §3), and an attempt cannot start from a template without one.
 */
export const DEFAULT_PASS_RATIO = 0.5;
export const isPassed = (score: number, maxScore: number, passRatio: number): boolean => maxScore > 0 && score >= passRatio * maxScore;

export interface SummaryItem {
  status: ItemStatus | null;
  score: number | null;
  maxScore: number;
  provisional: boolean | null;
  topicIds: readonly string[];
}

export interface AttemptSummary {
  gradingStatus: GradingStatus;
  /** Every item GRADED: nothing symbolic, AI or human-review is left (ADR-0032). */
  final: boolean;
  score: number;
  maxScore: number;
  passed: boolean;
  perTopic: { topicId: string; score: number; max: number }[];
}

const MAX_TOPICS = 100;

/** Score, pass and per-topic figures for exam.graded. Provisional AI scores count in the score but not in pass or topics (ADR-0036). */
export function summarizeAttempt(items: readonly SummaryItem[], passRatio: number): AttemptSummary {
  const graded = items.filter((i) => i.status === 'GRADED');
  const counted = graded.filter((i) => i.provisional !== true);
  const total = (list: readonly SummaryItem[]) => list.reduce((sum, i) => sum + (i.score ?? 0), 0);
  const score = total(graded);
  const maxScore = items.reduce((sum, i) => sum + i.maxScore, 0);
  const topics = new Map<string, { score: number; max: number }>();
  for (const item of counted) {
    for (const topicId of item.topicIds) {
      const t = topics.get(topicId) ?? { score: 0, max: 0 };
      topics.set(topicId, { score: t.score + (item.score ?? 0), max: t.max + item.maxScore });
    }
  }
  return {
    gradingStatus: gradingStatusOf(items.map((i) => i.status)),
    final: items.every((i) => i.status === 'GRADED'),
    score,
    maxScore,
    passed: isPassed(total(counted), maxScore, passRatio),
    perTopic: [...topics].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, MAX_TOPICS).map(([topicId, t]) => ({ topicId, ...t })),
  };
}

export interface ExamItemRow {
  question_id: string;
  type: QuestionType;
  stem: Bilingual;
  max_score: string | number;
  answer: unknown;
  status: ItemStatus | null;
  score: string | number | null;
  feedback: Bilingual | null;
  provisional: boolean | null;
}

export const toExamQuestion = (row: Pick<ExamItemRow, 'question_id' | 'type' | 'stem' | 'max_score'>, locale: Locale): Schemas['ExamQuestion'] => ({
  questionId: row.question_id,
  type: row.type,
  stem: row.stem[locale],
  maxScore: Number(row.max_score),
});

export const toResultItem = (row: ExamItemRow, locale: Locale): Schemas['ExamResultItem'] => ({
  questionId: row.question_id,
  status: row.status ?? 'UNDETERMINED',
  ...(row.score === null ? {} : { score: Number(row.score) }),
  maxScore: Number(row.max_score),
  ...(row.feedback === null ? {} : { feedback: row.feedback[locale] }),
  ...(row.provisional === null ? {} : { provisional: row.provisional }),
});

export interface ExamRow {
  attempt_id: string;
  template_id: string;
  mode: ExamMode;
  status: 'ACTIVE' | 'SUBMITTED';
  grading_status: GradingStatus | null;
  score: string | number | null;
  max_score: string | number | null;
  passed: boolean | null;
  deadline: string | Date;
  created_at: string | Date;
  submitted_at: string | Date | null;
}

export const isExpired = (exam: Pick<ExamRow, 'status' | 'deadline'>, now: number): boolean =>
  exam.status === 'ACTIVE' && now > new Date(exam.deadline).getTime() + GRACE_MS;

export const toSummary = (row: ExamRow): Schemas['ExamSummary'] => ({
  attemptId: row.attempt_id,
  templateId: row.template_id,
  mode: row.mode,
  status: row.status,
  ...(row.grading_status === null ? {} : { gradingStatus: row.grading_status }),
  startedAt: iso(row.created_at),
  ...(row.submitted_at === null ? {} : { submittedAt: iso(row.submitted_at) }),
});

/**
 * The solution shown after submit (api.md §4.3 `/review`).
 * shortcut: content authors no worked solutions yet, so this is the answer key as text (symbolic form, value and unit,
 * option IDs, true/false, model answer); serve the authored solution once content.questions carries one.
 */
export function solutionOf(q: { answer_key: unknown; symbolic_form: string | null; units: string | null }): string {
  if (q.symbolic_form) return q.symbolic_form;
  const key = q.answer_key;
  const text = Array.isArray(key) ? key.join(', ') : typeof key === 'string' ? key : JSON.stringify(key);
  return q.units ? `${text} ${q.units}` : text;
}

/** Strict `ReviewRequestCreate`. */
export function parseReviewRequest(input: unknown): { questionId: string; reason: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw problems.validationFailed([{ path: '', message: 'Body must be a JSON object' }]);
  }
  const body = input as Record<string, unknown>;
  const errors = Object.keys(body)
    .filter((name) => name !== 'questionId' && name !== 'reason')
    .map((path) => ({ path, message: 'Unknown field' }));
  if (typeof body['questionId'] !== 'string' || !ULID.test(body['questionId'])) errors.push({ path: 'questionId', message: 'Must be a ULID' });
  const reason = body['reason'];
  if (typeof reason !== 'string' || reason.trim() === '' || reason.length > 2000) errors.push({ path: 'reason', message: 'Must be 1 to 2000 characters' });
  if (errors.length > 0) throw problems.validationFailed(errors);
  return { questionId: body['questionId'] as string, reason: reason as string };
}
