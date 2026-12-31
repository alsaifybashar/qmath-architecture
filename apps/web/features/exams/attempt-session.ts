import { clearLocal, drainSaves, isStale, loadLocal, notSavedReason, sameAnswer, saveLocal, toAnswer, toDraft, unsentScope, type Draft } from './answers';
import { examsApi, forgetKeyOn, idempotencyKey, SAVE_TIMEOUT_MS, type ApiResult, type ExamQuestion, type ExamState, type Problem } from './api';
import { endsAt } from './clock';

const SAVE_DEBOUNCE_MS = 800;
const RETRY_MS = 5_000;
// The server takes answers until 15 s after the deadline (GRACE_MS, packages/modules/src/exams/domain/exam.ts).
const LAST_CHANCE_MS = 10_000;
const LAST_CHANCE_RETRY_MS = 1_000;

export interface AttemptView {
  loaded?: ApiResult<ExamState>;
  /** When the time is up, on this page's clock (clock.ts). */
  end?: number;
  drafts: Record<string, Draft>;
  onServer: ReadonlySet<string>;
  refused: ReadonlySet<string>;
  /** Questions whose draft gave way to a newer answer, saved in another tab or on another device. */
  replaced: ReadonlySet<string>;
  sync: 'saved' | 'saving' | 'unsaved' | 'signedOut';
  /** Being submitted: what is typed now would not be graded. */
  locked: boolean;
  submitProblem?: Problem | undefined;
  /** The time is up and the last retries have ended: an answer that still waits is not saved. */
  retriesOver: boolean;
}

/** `notSaved`: what the student sees is not what will be graded (notSavedReason). */
export type AnswerState = 'answered' | 'unanswered' | 'notSaved';

export type Question = 'submit' | 'notSaved' | 'saveFailed';

interface Pending {
  answer: unknown;
  typedAt: number;
}

const without = (set: ReadonlySet<string>, id: string) => new Set([...set].filter((other) => other !== id));

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * One attempt in one tab: drafts, the save queue and the submit. A draft stays on this device from the first key until
 * the server confirms that same answer, so whatever is left there when the attempt closes never reached the server;
 * the result page shows it (UnsentAnswers).
 */
export function createAttemptSession(
  attemptId: string,
  onClosed: () => void,
  { api = examsApi, storage }: { api?: Pick<typeof examsApi, 'state' | 'save' | 'submit'>; storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> } = {},
) {
  let view: AttemptView = { drafts: {}, onServer: new Set(), refused: new Set(), replaced: new Set(), sync: 'saved', locked: false, retriesOver: false };
  let questions: ExamQuestion[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> = Promise.resolve();
  let closed = false;
  let expired = false;
  const pending = new Map<string, Pending>();
  const listeners = new Set<() => void>();
  const scope = unsentScope(attemptId);

  function set(change: Partial<AttemptView>) {
    view = { ...view, ...change };
    for (const listener of listeners) listener();
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    onClosed();
  }

  const typeOf = (questionId: string) => questions.find((q) => q.questionId === questionId)?.type ?? '';

  /** Reads the stored set again before each change, so two tabs never write over each other's questions. */
  function store(change: (unsent: Map<string, Draft>) => void) {
    const unsent = new Map(Object.entries(loadLocal(scope, storage)));
    change(unsent);
    if (unsent.size === 0) clearLocal(scope, storage);
    else saveLocal(scope, Object.fromEntries(unsent), storage);
    return unsent;
  }

  /** Brings the stored drafts in line with the answers the server holds. */
  function reconcile({ answers, questions: asked }: ExamState) {
    questions = asked;
    // Drafts of the version before this one may be older than the server's answer, so they count only where it has none.
    const old = loadLocal(attemptId, storage);
    const unsent = store((s) => {
      for (const { questionId, type } of asked) {
        const draft = old[questionId];
        if (draft?.text.trim() && !(questionId in answers) && !s.has(questionId)) s.set(questionId, draft);
        if (questionId in answers && sameAnswer(toAnswer(type, s.get(questionId)), answers[questionId])) s.delete(questionId);
      }
    });
    clearLocal(attemptId, storage);
    return unsent;
  }

  const reasonFor = (questionId: string) => notSavedReason(typeOf(questionId), view.drafts[questionId], view.onServer.has(questionId), view.refused.has(questionId));
  function stateOf(questionId: string): AnswerState {
    if (reasonFor(questionId) !== undefined || (view.retriesOver && pending.has(questionId))) return 'notSaved';
    return toAnswer(typeOf(questionId), view.drafts[questionId]) === undefined ? 'unanswered' : 'answered';
  }
  const notSaved = () => questions.map((q) => q.questionId).filter((id) => reasonFor(id) !== undefined);

  /** Saves one answer. Runs its follow-up at once, so an edit made meanwhile is always told apart from the sent answer. */
  async function saveOne(questionId: string, sent: Pending) {
    const sentAt = Date.now();
    const result = await api.save(attemptId, questionId, sent.answer, Math.max(0, sentAt - sent.typedAt));
    const next = pending.get(questionId);
    if (isStale(result)) {
      store((s) => {
        // Another tab may have stored a newer draft.
        if ((s.get(questionId)?.typedAt ?? 0) <= sent.typedAt) s.delete(questionId);
      });
      set({ onServer: new Set([...view.onServer, questionId]), refused: without(view.refused, questionId) });
      if (next === sent) {
        set({ drafts: { ...view.drafts, [questionId]: toDraft(result.problem.extra.answer) }, replaced: new Set([...view.replaced, questionId]) });
      }
    } else if (next !== undefined && next !== sent) {
      // The server dates the sent answer by its arrival, so after a slow request it could look newer than this edit.
      const typedAt = Math.max(next.typedAt, Math.min(Date.now(), sentAt + SAVE_TIMEOUT_MS));
      pending.set(questionId, { ...next, typedAt });
      store((s) => {
        const draft = s.get(questionId);
        if (draft?.typedAt === next.typedAt) s.set(questionId, { ...draft, typedAt });
      });
    }
    return result;
  }

  async function saveAll(): Promise<void> {
    clearTimeout(timer);
    if (closed) return;
    if (pending.size === 0) return set({ sync: 'saved' });
    set({ sync: 'saving' });
    const sent = new Map<string, unknown>();
    const outcomes = await drainSaves(pending, (questionId, next) => {
      sent.set(questionId, next.answer);
      return saveOne(questionId, next);
    });
    const onServer = new Set(view.onServer);
    const refused = new Set(view.refused);
    for (const [questionId, outcome] of outcomes) {
      // With a newer answer waiting, the refused one no longer matters.
      if (outcome === 'refused' && !pending.has(questionId)) refused.add(questionId);
      if (outcome !== 'saved') continue;
      onServer.add(questionId);
      refused.delete(questionId);
      store((s) => {
        const draft = view.drafts[questionId];
        if (sameAnswer(toAnswer(typeOf(questionId), s.get(questionId)), sent.get(questionId))) s.delete(questionId);
        // The field was emptied while its first answer was on the way.
        else if (draft && !s.has(questionId) && toAnswer(typeOf(questionId), draft) === undefined) s.set(questionId, draft);
      });
    }
    set({ onServer, refused });
    const results = [...outcomes.values()];
    if (results.includes('closed')) return close();
    if (pending.size === 0) return set({ sync: 'saved' });
    // Only edits made during this save are left: send them now, without a warning.
    if (!results.includes('failed') && !results.includes('signedOut')) return saveAll();
    set({ sync: results.includes('signedOut') ? 'signedOut' : 'unsaved' });
    timer = setTimeout(() => void flush(), RETRY_MS);
  }

  /** Saves run one after another, so an older answer can never land on the server after a newer one. */
  const flush = () => (saving = saving.then(saveAll));

  async function post() {
    const submitted = await api.submit(attemptId, idempotencyKey(`submit:${attemptId}`));
    // 409: already submitted, by the auto-submit job or a lazy read.
    if (submitted.ok || submitted.problem.status === 409) return close();
    forgetKeyOn(`submit:${attemptId}`, submitted.problem);
    set({ locked: false, submitProblem: submitted.problem });
  }

  /** Submits by itself, after using the server's grace period for answers that could not be saved yet. */
  async function timeUp() {
    if (closed) return;
    expired = true;
    set({ locked: true });
    const until = (view.end ?? 0) + LAST_CHANCE_MS;
    const retry = async () => {
      await flush();
      while (pending.size > 0 && !closed && performance.now() < until) {
        await sleep(LAST_CHANCE_RETRY_MS);
        await flush();
      }
    };
    await Promise.race([retry(), sleep(Math.max(0, until - performance.now()))]);
    if (closed) return;
    set({ retriesOver: true });
    await post();
  }

  return {
    view: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    reasonFor,
    stateOf,
    notSaved,
    /** How many questions have no answer at all: neither in the field nor on the server. */
    unanswered: () => questions.filter((q) => stateOf(q.questionId) === 'unanswered').length,
    /** After the time and the last retries: how many typed answers the server has not confirmed. 0 while none waits and the submit has not failed. */
    unconfirmed: () =>
      view.retriesOver && (pending.size > 0 || view.submitProblem !== undefined)
        ? questions.filter(({ questionId: id }) => stateOf(id) === 'notSaved' && reasonFor(id) !== 'empty').length
        : 0,
    timeUp,

    async load() {
      const loaded = await api.state(attemptId);
      if (!loaded.ok) return set({ loaded });
      const unsent = reconcile(loaded.body);
      if (loaded.body.status === 'SUBMITTED') return close();
      const answers = Object.fromEntries(Object.entries(loaded.body.answers).map(([id, answer]) => [id, toDraft(answer)]));
      for (const { questionId, type } of questions) {
        const answer = toAnswer(type, unsent.get(questionId));
        // A draft stored without its time may be older than the server's answer, so it is sent as the oldest: it counts only where there is none.
        if (answer !== undefined) pending.set(questionId, { answer, typedAt: unsent.get(questionId)?.typedAt ?? 0 });
        // Saved before formulas were converted: the page draws it as readable, but the grader would refuse it.
        const converted = type === 'symbolic' && !unsent.has(questionId) ? toAnswer(type, answers[questionId]) : undefined;
        if (converted !== undefined && converted !== answers[questionId]?.text) pending.set(questionId, { answer: converted, typedAt: Date.now() });
      }
      set({ loaded, drafts: { ...answers, ...Object.fromEntries(unsent) }, onServer: new Set(Object.keys(answers)), end: endsAt(loaded.body.remainingSec) });
      if (pending.size > 0) void flush();
    },

    /** The device clock can stop while a laptop sleeps: takes the server's remaining time again. */
    async resync() {
      const loaded = await api.state(attemptId);
      if (!loaded.ok || closed) return;
      if (loaded.body.status === 'SUBMITTED') {
        reconcile(loaded.body);
        return close();
      }
      set({ end: endsAt(loaded.body.remainingSec) });
    },

    change({ questionId, type }: ExamQuestion, draft: Draft) {
      if (view.locked || closed) return;
      set({ drafts: { ...view.drafts, [questionId]: draft }, refused: without(view.refused, questionId), replaced: without(view.replaced, questionId) });
      const typedAt = Date.now();
      const answer = toAnswer(type, draft);
      store((s) => {
        if (answer === undefined && reasonFor(questionId) === undefined) s.delete(questionId);
        else s.set(questionId, { ...draft, typedAt });
      });
      if (answer === undefined) {
        // Else the "1" of a "1/3" being typed would still be sent, and graded.
        pending.delete(questionId);
        return;
      }
      pending.set(questionId, { answer, typedAt });
      set({ sync: 'saving' });
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
    },

    async submit(ask: (question: Question) => boolean) {
      if (view.locked || closed) return;
      if (expired) return timeUp();
      const known = new Set(notSaved());
      if (!ask(known.size > 0 ? 'notSaved' : 'submit')) return;
      set({ locked: true, submitProblem: undefined });
      const { replaced } = view;
      await flush();
      // The time ran out meanwhile: timeUp takes over.
      if (closed || expired) return;
      // An answer on the page just changed: the student sees it before anything is submitted.
      if (view.replaced !== replaced) return set({ locked: false });
      // Asked of the state after every save, so a refusal of a save already on its way counts too.
      if ([...pending.keys(), ...notSaved()].some((id) => !known.has(id)) && !ask('saveFailed')) return set({ locked: false });
      await post();
    },
  };
}
