import type { ApiResult, Problem } from './api';
import { boxesOf, emptyBoxes, joinBoxes, type Grid } from './grid';
import { readTyped, toGraderText, type Reading } from './typed-maths';

/** What an input holds while the student types; `unit` only for numeric questions. */
export interface Draft {
  text: string;
  unit?: string;
  /** When it was typed, on this device's clock. Set on the drafts that are stored. */
  typedAt?: number;
  /** An exercise with random numbers: the draw it answers. It is never shown beside other numbers. */
  draw?: string | undefined;
}

export const isEmpty = (d: Draft) => d.text === '' && !d.unit;

const GROUPED = /^[-−+]?[1-9]\d{0,2}(?:\s\d{3})+(?:[.,]\d+)?$/;

function readNumber(text: string): number | undefined {
  const value = Number((GROUPED.test(text) ? text.replace(/\s/g, '') : text).replaceAll('−', '-').replace(',', '.'));
  return Number.isFinite(value) ? value : undefined;
}

/**
 * Whether the grader would refuse a comma or read it as something the student may not mean (`parse` in
 * services/grader/api/grade.py): "2,5" is a decimal, except directly inside log and ln, where it gives the base.
 */
function hasUnclearComma(text: string): boolean {
  const inLog = [false];
  for (const [token] of text.matchAll(/(?:(?:log|ln)\s*)?\(|\)|\d+(?:\.\d*|,\d+(?![.,]?\d))?|\.\d+|,/g)) {
    if (token.endsWith('(')) inLog.push(token !== '(');
    else if (token === ')') inLog.pop();
    else if (token.includes(',') && (token === ',') !== (inLog.at(-1) ?? false)) return true;
  }
  return false;
}

/** What the visual editor writes for a place that is still empty, such as the root of `1/sqrt(□)`. */
export const EMPTY_PLACE = '□';

/** What the grader gets for one formula, or for one box of a matrix. */
function formulaAnswer(text: string): string | undefined {
  if (text.trim() === '' || text.includes(EMPTY_PLACE)) return undefined;
  const converted = toGraderText(text);
  return hasUnclearComma(converted) ? undefined : converted;
}

/** How the grader reads one formula or box. Undefined too for one that is not sent: that has its own note. */
export function readingOf(text: string): Reading {
  const answer = formulaAnswer(text);
  return answer === undefined ? undefined : readTyped(answer);
}

/** Why one formula or box is not sent: it is empty (`unfinished`), it waits for the digits of "2," or for an empty place (`halfTyped`), or its comma is unclear. */
function faultIn(text: string): 'unreadable' | 'unfinished' | 'halfTyped' | undefined {
  if (text.trim() === '') return 'unfinished';
  if (formulaAnswer(text) !== undefined) return undefined;
  if (text.includes(EMPTY_PLACE)) return 'halfTyped';
  return /\d,\s*$/.test(text) && formulaAnswer(`${text.trimEnd()}0`) !== undefined ? 'halfTyped' : 'unreadable';
}

/** The box that keeps a matrix from being an answer: the first unclear one, else the first empty one, else the first half-typed one. */
export function faultyBox(text: string, grid: Grid) {
  const faults = (boxesOf(text, grid) ?? emptyBoxes(grid)).map(faultIn);
  const reason = (['unreadable', 'unfinished', 'halfTyped'] as const).find((r) => faults.includes(r));
  return reason && { index: faults.indexOf(reason), reason };
}

/** What decides how an answer is written. */
export type AnswerShape = { type: string; grid?: Grid | undefined };

/**
 * The `Answer` the exams module accepts for a question type (packages/modules/src/exams/domain/grading.ts): an option
 * ID for `mc`, a boolean for `tf`, a number or `{value, unit}` for `numeric`, what the grader reads for `symbolic` (every box of a `grid`), and text otherwise. Undefined while the
 * draft is not yet an answer, so nothing invalid is saved.
 */
export function toAnswer({ type, grid }: AnswerShape, draft: Draft | undefined): unknown {
  const text = draft?.text.trim() ?? '';
  if (text === '') return undefined;
  switch (type) {
    case 'tf':
      return text === 'true' ? true : text === 'false' ? false : undefined;
    case 'numeric': {
      const value = readNumber(text);
      if (value === undefined) return undefined;
      const unit = draft?.unit?.trim();
      return unit ? { value, unit } : value;
    }
    case 'mc':
      return text;
    case 'symbolic': {
      if (!grid) return formulaAnswer(draft?.text ?? '');
      const answers = boxesOf(text, grid)?.map(formulaAnswer);
      return answers?.every((answer) => answer !== undefined) ? joinBoxes(answers, grid) : undefined;
    }
    default:
      return draft?.text;
  }
}

/**
 * Why what the student sees is not what will be graded, or undefined when it is (or is on its way to the server). An
 * empty field counts only when the server holds an earlier answer, which stays there: the API cannot clear an answer.
 * `unfinished`: a matrix that only waits for its empty boxes. `halfTyped`: only for the digits after a decimal comma, or for an empty place in the visual editor.
 */
export function notSavedReason(q: AnswerShape, draft: Draft | undefined, saved: boolean, rejected: boolean): 'rejected' | 'unreadable' | 'unfinished' | 'halfTyped' | 'empty' | undefined {
  if (toAnswer(q, draft) !== undefined) return rejected ? 'rejected' : undefined;
  if (draft?.text.trim() || draft?.unit?.trim()) {
    if (q.type !== 'symbolic') return 'unreadable';
    return (q.grid ? faultyBox(draft.text, q.grid)?.reason : faultIn(draft.text)) ?? 'unreadable';
  }
  return saved ? 'empty' : undefined;
}

/** The draft that shows a saved answer again. */
export function toDraft(answer: unknown): Draft {
  if (typeof answer === 'string') return { text: answer };
  if (typeof answer === 'boolean' || typeof answer === 'number') return { text: String(answer) };
  if (Array.isArray(answer) && typeof answer[0] === 'string') return { text: answer[0] };
  if (typeof answer === 'object' && answer !== null) {
    const { value, unit } = answer as { value?: unknown; unit?: unknown };
    return { text: typeof value === 'number' ? String(value) : '', ...(typeof unit === 'string' ? { unit } : {}) };
  }
  return { text: '' };
}

/** Whether two answers are the same, whatever the key order: Postgres reorders the keys of `{value, unit}`. */
export const sameAnswer = (a: unknown, b: unknown): boolean => a !== undefined && b !== undefined && JSON.stringify(toDraft(a)) === JSON.stringify(toDraft(b));

/** Drafts of an attempt that the server has not confirmed (attempt-session.ts). */
export const unsentScope = (attemptId: string) => `unsent:${attemptId}`;

const PREFIX = 'qm:exam:';
const storageKey = (attemptId: string) => `${PREFIX}${attemptId}`;

/** The draft of an exercise that was not sent. The student is part of the key, so two students in two tabs never write over each other. */
export const exerciseScope = (owner: string, exerciseId: string) => `exercise:${owner}:${exerciseId}`;

/** An exercise draft of another student, or one from before drafts had an owner. An exam draft (an attempt ID or `unsent:`) never is. */
export const isOthersDraft = (key: string, owner: string) => key.startsWith(storageKey('exercise:')) && !key.startsWith(storageKey(exerciseScope(owner, '')));

/**
 * Drafts kept on this device, so a reload or a lost connection loses nothing (README §5.3). Reading
 * `globalThis.localStorage` itself throws when the browser blocks storage, so each helper does it inside its `try`.
 */
export function loadLocal(attemptId: string, storage?: Pick<Storage, 'getItem'>): Record<string, Draft> {
  try {
    const parsed: unknown = JSON.parse((storage ?? globalThis.localStorage)?.getItem(storageKey(attemptId)) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, d]) => typeof (d as Draft | null)?.text === 'string')) as Record<string, Draft>;
  } catch {
    return {};
  }
}

export function saveLocal(attemptId: string, drafts: Record<string, Draft>, storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? globalThis.localStorage)?.setItem(storageKey(attemptId), JSON.stringify(drafts));
  } catch {
    // Storage full or disabled: the server copy still autosaves.
  }
}

export function clearLocal(attemptId: string, storage?: Pick<Storage, 'removeItem'>): void {
  try {
    (storage ?? globalThis.localStorage)?.removeItem(storageKey(attemptId));
  } catch {
    // Nothing to clear.
  }
}

/** On sign-out and account deletion: every exam and exercise draft leaves the device with the student. */
export function clearAllLocal(): void {
  try {
    for (const key of Object.keys(globalThis.localStorage)) if (key.startsWith(PREFIX)) globalThis.localStorage.removeItem(key);
  } catch {
    // Nothing to clear.
  }
}

/** The time of a stored exercise draft or set. One in the future is from before the clock of the device was put right, and counts as old. */
export const storedTime = (at: number | undefined) => (at !== undefined && at <= Date.now() ? at : 0);

/** When the exercise draft under `key` was typed. */
export const draftTime = (key: string) => storedTime(loadLocal(key.slice(PREFIX.length))['answer']?.typedAt);

/** Stores an exercise draft, or removes it once it is empty or `sent`, unless a newer one is there from another tab. */
export function keepDraft(scope: string, draft: Draft, sent = false): void {
  if (draftTime(storageKey(scope)) > (draft.typedAt ?? 0)) return;
  if (sent || isEmpty(draft)) clearLocal(scope);
  else saveLocal(scope, { answer: draft });
}

export type SaveOutcome = 'saved' | 'stale' | 'refused' | 'closed' | 'failed' | 'signedOut';

export const isStale = (result: ApiResult<undefined>): result is { ok: false; problem: Problem & { extra: { answer: unknown } } } =>
  !result.ok && result.problem.code === 'CONFLICT' && result.problem.extra?.['answer'] !== undefined;

/**
 * Sends each pending answer once, in order, and says what happened to each. A sent answer leaves `pending` only if it
 * is still the latest one for its question, so an edit made during the save is sent next time; one withdrawn from
 * `pending` before its turn is not sent. 400/413 mean the
 * module refused the answer (retrying cannot help); `CONFLICT` that the server holds a newer one; `EXAM_CLOSED` stops at once.
 */
export async function drainSaves<T>(pending: Map<string, T>, save: (questionId: string, answer: T) => Promise<ApiResult<undefined>>): Promise<Map<string, SaveOutcome>> {
  const outcomes = new Map<string, SaveOutcome>();
  for (const [questionId, answer] of [...pending]) {
    if (!pending.has(questionId)) continue;
    const result = await save(questionId, answer);
    const { status, code } = result.ok ? { status: result.status, code: undefined } : result.problem;
    if (code === 'EXAM_CLOSED') {
      outcomes.set(questionId, 'closed');
      return outcomes;
    }
    const outcome: SaveOutcome = result.ok ? 'saved' : isStale(result) ? 'stale' : status === 400 || status === 413 ? 'refused' : status === 401 ? 'signedOut' : 'failed';
    if ((outcome === 'saved' || outcome === 'stale' || outcome === 'refused') && pending.get(questionId) === answer) pending.delete(questionId);
    outcomes.set(questionId, outcome);
  }
  return outcomes;
}
