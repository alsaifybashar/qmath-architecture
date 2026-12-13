/** What an input holds while the student types; `unit` only for numeric questions. */
export interface Draft {
  text: string;
  unit?: string;
}

/**
 * The `Answer` the exams module accepts for a question type (packages/modules/src/exams/domain/grading.ts): an option
 * ID for `mc`, a boolean for `tf`, a number or `{value, unit}` for `numeric`, and text otherwise. Undefined while the
 * draft is not yet an answer, so nothing invalid is saved.
 */
export function toAnswer(type: string, draft: Draft | undefined): unknown {
  const text = draft?.text.trim() ?? '';
  if (text === '') return undefined;
  switch (type) {
    case 'tf':
      return text === 'true' ? true : text === 'false' ? false : undefined;
    case 'numeric': {
      const value = Number(text.replace(',', '.'));
      if (!Number.isFinite(value)) return undefined;
      const unit = draft?.unit?.trim();
      return unit ? { value, unit } : value;
    }
    case 'mc':
      return text;
    default:
      return draft?.text;
  }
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

const storageKey = (attemptId: string) => `qm:exam:${attemptId}`;

/** Drafts kept on this device until submit, so a reload or a lost connection loses nothing (README §5.3). */
export function loadLocal(attemptId: string, storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): Record<string, Draft> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(storageKey(attemptId)) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, d]) => typeof (d as Draft | null)?.text === 'string')) as Record<string, Draft>;
  } catch {
    return {};
  }
}

export function saveLocal(attemptId: string, drafts: Record<string, Draft>, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(storageKey(attemptId), JSON.stringify(drafts));
  } catch {
    // Storage full or disabled: the server copy still autosaves.
  }
}

export function clearLocal(attemptId: string, storage: Pick<Storage, 'removeItem'> | undefined = globalThis.localStorage): void {
  try {
    storage?.removeItem(storageKey(attemptId));
  } catch {
    // Nothing to clear.
  }
}
