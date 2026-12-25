import { clearLocal, drainSaves, loadLocal, notSavedReason, sameAnswer, saveLocal, toAnswer, toDraft, unsentScope, type Draft } from './answers';
import { examsApi, forgetKeyOn, idempotencyKey, type ApiResult, type ExamQuestion, type ExamState, type Problem } from './api';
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
  sync: 'saved' | 'saving' | 'unsaved' | 'signedOut';
  /** Being submitted: what is typed now would not be graded. */
  locked: boolean;
  submitProblem?: Problem | undefined;
}

export type Question = 'submit' | 'notSaved' | 'saveFailed';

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
  let view: AttemptView = { drafts: {}, onServer: new Set(), refused: new Set(), sync: 'saved', locked: false };
  let questions: ExamQuestion[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> = Promise.resolve();
  let closed = false;
  let expired = false;
  const pending = new Map<string, unknown>();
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
  const notSaved = () => questions.map((q) => q.questionId).filter((id) => reasonFor(id) !== undefined);

  async function saveAll(): Promise<void> {
    clearTimeout(timer);
    if (closed) return;
    if (pending.size === 0) return set({ sync: 'saved' });
    set({ sync: 'saving' });
    const sent = new Map<string, unknown>();
    const outcomes = await drainSaves(pending, (questionId, answer) => {
      sent.set(questionId, answer);
      return api.save(attemptId, questionId, answer);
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
    if (!closed) await post();
  }

  return {
    view: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    reasonFor,
    notSaved,
    timeUp,

    async load() {
      const loaded = await api.state(attemptId);
      if (!loaded.ok) return set({ loaded });
      const unsent = reconcile(loaded.body);
      if (loaded.body.status === 'SUBMITTED') return close();
      const answers = Object.fromEntries(Object.entries(loaded.body.answers).map(([id, answer]) => [id, toDraft(answer)]));
      for (const { questionId, type } of questions) {
        const answer = toAnswer(type, unsent.get(questionId));
        if (answer !== undefined) pending.set(questionId, answer);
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
      set({ drafts: { ...view.drafts, [questionId]: draft }, refused: new Set([...view.refused].filter((id) => id !== questionId)) });
      const answer = toAnswer(type, draft);
      store((s) => {
        if (answer === undefined && reasonFor(questionId) === undefined) s.delete(questionId);
        else s.set(questionId, draft);
      });
      if (answer === undefined) {
        // Else the "1" of a "1/3" being typed would still be sent, and graded.
        pending.delete(questionId);
        return;
      }
      pending.set(questionId, answer);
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
      await flush();
      // The time ran out meanwhile: timeUp takes over.
      if (closed || expired) return;
      // Asked of the state after every save, so a refusal of a save already on its way counts too.
      if ([...pending.keys(), ...notSaved()].some((id) => !known.has(id)) && !ask('saveFailed')) return set({ locked: false });
      await post();
    },
  };
}
