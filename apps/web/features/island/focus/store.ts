import type { GamificationComponents } from '@qmath/contracts/api';
import { useEffect, useReducer, useSyncExternalStore } from 'react';
import type { ApiResult } from '../../exams/api';
import { pollDelay } from '../../exams/clock';
import { loadFailure } from '../../../components/shell/sign-in-prompt';
import { call } from '../../exercises/api';
import { me } from '../../lessons/save-queue';
import type { Island } from '../layout';
import type { IslandMessages } from '../messages';

type Schemas = GamificationComponents['schemas'];
type Session = Schemas['FocusSession'];
type FocusResult = Schemas['FocusResult'];

interface State {
  /** As the server last reported it. */
  island?: Island | undefined;
  /** Why the last report failed. The island before it stays, but not after the session of the student has ended. */
  failure?: 'signedOut' | 'failed' | undefined;
  session?: Session | undefined;
  /** What went wrong with the timer, until something changes. */
  problem?: 'running' | 'startFailed' | 'endFailed' | 'stuck' | undefined;
  /** What the last session gave, until the student closes it, starts another or leaves the page. */
  result?: (FocusResult & { sessionId: string }) | undefined;
  /** After a right answer: XP is on its way, the island got that many, or none came. */
  xp?: 'coming' | 'none' | number | undefined;
  /** Goes up when the student comes back and is not known to be the same: what else the page read before is not shown any more. */
  returns?: number | undefined;
}

const PATH = '/gamification/v1';
const TIMEOUT_MS = 10_000;
/** A device clock that is off by more than this is corrected. The `date` header has whole seconds and is a little old. */
const CLOCK_OFF_MS = 5_000;
const SETTLE_TRIES = 6;
const COLLECT_TRIES = 4;
/** Events take about ten seconds. With the one before the answer that makes four requests. */
const ASK_AFTER_MS = [5_000, 10_000, 20_000];
const XP_SHOWN_MS = 8_000;

// One state for the page, the shell and the dashboard card, so that they ask once and agree. It lasts while one of them shows it.
const EMPTY: State = {};
let state = EMPTY;
const listeners = new Set<() => void>();
let loading: Promise<ApiResult<Island>> | undefined;
/** Goes up with each change by the student, so that an older report does not undo it. */
let changes = 0;
let clockOff = 0;
let settling: string | undefined;
let student: string | undefined;
/** The last return did not say who came back, so what was read since can belong to another student than `student`. */
let unconfirmed = false;
let asking = 0;
/** The island before the first right answer that still waits for its XP, and how many wait. */
let base: Island | undefined;
let waiting = 0;
/** The last island whose XP was shown after an answer, so that none is shown twice. */
let seen: Island | undefined;

function set(change: State) {
  if (listeners.size === 0) return;
  state = { ...state, ...change };
  for (const tell of listeners) tell();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clear();
  };
}

/** Another student, nobody, or nothing left on the page that shows it. */
function clear(failure?: State['failure']) {
  changed();
  asking++;
  waiting = clockOff = 0;
  settling = student = base = seen = undefined;
  state = { failure, returns: state.returns };
  for (const tell of listeners) tell();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const timed: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const off = Date.parse(response.headers.get('date') ?? '') - Date.now();
  if (!Number.isNaN(off)) clockOff = Math.abs(off) > CLOCK_OFF_MS ? off : 0;
  return response;
};
const ask = async <T>(path: string, init: RequestInit = {}) => {
  const before = changes;
  const r = await call<T>(`${PATH}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }, timed);
  if (!r.ok && r.problem.status === 401 && before === changes && listeners.size > 0) clear('signedOut');
  return r;
};

/** Reads the island of this week, once for all who ask at the same time. A session whose time is up is settled by it. */
export function loadIsland(): Promise<ApiResult<Island>> {
  if (loading) return loading;
  const before = changes;
  const request = ask<Island>('/island').then((r) => {
    if (loading === request) loading = undefined;
    if (before !== changes) return r;
    if (!r.ok) {
      set({ failure: loadFailure(r.problem.status) });
      return r;
    }
    const last = state.session?.sessionId;
    // The same list as before is not drawn again.
    const topics = state.island && JSON.stringify(state.island.topics) === JSON.stringify(r.body.topics) ? state.island.topics : r.body.topics;
    set({ island: { ...r.body, topics }, failure: undefined, session: r.body.focus, ...(last === r.body.focus?.sessionId ? {} : { problem: undefined }) });
    if (last !== undefined && last !== r.body.focus?.sessionId) void collect(last);
    return r;
  });
  return (loading = request);
}

/** The student, where the page already knows. The first one counts: a page can be older than the sign-in of another. */
export function knowStudent(id: string | undefined) {
  student ??= id;
}

/** A request says that the session has ended: the next return counts as another student, also when it is the same. */
export function doubtStudent() {
  unconfirmed = true;
}

/**
 * Back in the tab: a session can have started or ended elsewhere, and another student can have signed in. Only the server
 * knows who it is. `/me` is not asked on every page load, because a class can share its rate limit (README §8). An
 * unknown student is no proof of another: then the island stays until it is read again. Without `island`, as with
 * gamification off, only who it is matters.
 */
export async function reopenStudy(island = true) {
  const who = await me();
  const same = who.ok && !unconfirmed && who.body.userId === student;
  unconfirmed = !who.ok;
  if (!same) set({ returns: (state.returns ?? 0) + 1 });
  if (!who.ok && who.problem.status === 401) return clear('signedOut');
  if (who.ok) {
    if (state.failure === 'signedOut') set({ failure: undefined });
    if (student !== undefined && student !== who.body.userId) clear();
    student = who.body.userId;
  }
  // Nobody knows whose result this is, but the server refuses the session of another student.
  if (!same && state.result) {
    const mine = await ask(`/focus-sessions/${encodeURIComponent(state.result.sessionId)}/end`, { method: 'POST' });
    if (!mine.ok && mine.problem.status === 404) set({ result: undefined });
    // Without an answer it is still not known whose it is, so the next return asks again.
    else if (!mine.ok) unconfirmed = true;
  }
  if (island) await loadIsland();
}

/** A result stays on the page, so from here on it must be known whose it is. */
async function askStudent() {
  if (student !== undefined) return;
  const who = await me();
  if (who.ok) knowStudent(who.body.userId);
}

/** What the student changed is newer than any report on its way. */
function changed() {
  changes++;
  loading = undefined;
}

export async function startFocus(minutes: Schemas['FocusSessionCreate']['minutes'], topicId: string | undefined): Promise<void> {
  set({ problem: undefined });
  const r = await ask<Session>('/focus-sessions', { method: 'POST', body: JSON.stringify({ minutes, ...(topicId ? { topicId } : {}) }) });
  if (!r.ok && r.problem.status === 401) return;
  changed();
  if (r.ok) return set({ session: r.body, result: undefined });
  // Another one runs, or the answer was lost on its way back: the island has it in both cases.
  await loadIsland();
  if (!state.session) set({ problem: 'startFailed' });
  else if (r.problem.status === 409) set({ problem: 'running' });
}

/** What a session gave. It ends the session when it still runs, and gives the same again when it does not. False when the server did not say. */
async function end(sessionId: string): Promise<boolean> {
  const before = student;
  const r = await ask<FocusResult>(`/focus-sessions/${encodeURIComponent(sessionId)}/end`, { method: 'POST' });
  if (!r.ok && r.problem.status !== 404) return r.problem.status === 401;
  if (before !== student && before !== undefined) return true;
  changed();
  set({ ...(state.session?.sessionId === sessionId ? { session: undefined } : {}), ...(r.ok ? { result: { ...r.body, sessionId } } : {}) });
  if (r.ok) void askStudent();
  await loadIsland();
  return true;
}

export async function endFocus(sessionId: string): Promise<void> {
  set({ problem: undefined });
  if (!(await end(sessionId))) set({ problem: 'endFailed' });
}

/** The server settled this session; its result is worth a few tries. */
async function collect(sessionId: string) {
  for (let n = 0; n < COLLECT_TRIES && listeners.size > 0; n++) {
    if (await end(sessionId)) return;
    await sleep(pollDelay(n));
  }
}

export const closeResult = () => set({ result: undefined });

export async function saveGoal(dailyXp: Island['dailyGoal']): Promise<boolean> {
  const r = await ask<Schemas['Goal']>('/goal', { method: 'PUT', body: JSON.stringify({ dailyXp }) });
  if (!r.ok) return false;
  changed();
  if (state.island) set({ island: { ...state.island, dailyGoal: r.body.dailyXp } });
  void loadIsland();
  return true;
}

const secondsLeft = (session: Session) => Math.max(0, Math.ceil((Date.parse(session.endsAt) - Date.now() - clockOff) / 1000));

/**
 * The time is up here. The server decides when it really is, so this asks for the island until the session is gone and
 * never ends it, which could cost the last minute. After the last try the student can ask again.
 */
async function settle({ sessionId }: Session) {
  if (settling === sessionId) return;
  settling = sessionId;
  // The clock can be corrected on the way, and then there is time left again.
  for (let n = 0; n < SETTLE_TRIES && state.session?.sessionId === sessionId && secondsLeft(state.session) === 0; n++) {
    if (n > 0) await sleep(pollDelay(n - 1));
    await loadIsland();
  }
  if (state.session?.sessionId === sessionId && secondsLeft(state.session) === 0) set({ problem: 'stuck' });
}

export function settleAgain(session: Session) {
  settling = undefined;
  set({ problem: undefined });
  void settle(session);
}

/** XP that the island got between two reports, without focus time and planner items: those show their own. */
function gained(from: Island, to: Island): number {
  const reported = to.today.selfReportedXp - (from.today.date === to.today.date ? from.today.selfReportedXp : 0);
  return to.xp - (from.weekStart === to.weekStart ? from.xp : 0) - reported;
}

/**
 * Call it when an answer is sent, and what it returns when the answer is right. The student then sees that XP is on its
 * way, and by how much `GET /island` went up: that can include a lesson finished just before, so the text is about the
 * island. Four requests at most, and nothing waits for them. Without the shell, or with gamification off, none.
 */
export function watchXp(owner: string | undefined): () => void {
  if (listeners.size === 0) return () => undefined;
  knowStudent(owner);
  const before = loadIsland().then((r) => (r.ok ? r.body : undefined));
  return () => void expectXp(before);
}

async function expectXp(before: Promise<Island | undefined>) {
  const run = ++asking;
  if (++waiting === 1) base = undefined;
  const island = await before;
  if (run !== asking) return;
  base ??= island && seen && gained(island, seen) > 0 ? seen : island;
  if (base && (waiting === 1 || state.xp === undefined)) set({ xp: 'coming' });
  for (const wait of ASK_AFTER_MS) {
    await sleep(wait);
    if (run !== asking) return;
    const r = await loadIsland();
    if (run !== asking) return;
    if (!r.ok) {
      set({ xp: undefined });
      continue;
    }
    base ??= r.body;
    const xp = gained(base, r.body);
    set({ xp: xp > 0 ? xp : 'coming' });
    if (xp > 0) seen = r.body;
    // The XP of a second right answer can come later.
    if (xp > 0 && waiting === 1) break;
  }
  waiting = 0;
  if (state.xp === 'coming') set({ xp: 'none' });
  await sleep(XP_SHOWN_MS);
  if (run === asking) set({ xp: undefined });
}

/** The student left the page of the exercise. */
export function stopXp() {
  asking++;
  waiting = 0;
  set({ xp: undefined });
}

export const useStudy = (): State =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => EMPTY,
  );

/** The seconds left, from `endsAt`; undefined without a session. */
export function useSecondsLeft(session: Session | undefined): number | undefined {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!session) return;
    const timer = setInterval(() => {
      tick();
      if (secondsLeft(session) === 0) void settle(session);
      else settling = undefined;
    }, 1000);
    return () => clearInterval(timer);
  }, [session]);
  return session && secondsLeft(session);
}

/** The daily limit took some or all of the XP: the rule is 1 XP for every 3 minutes (ADR-0059). */
export const limited = ({ minutes, xp }: FocusResult) => xp < Math.floor(minutes / 3);
export const resultText = (m: IslandMessages, result: FocusResult) => `${m.focusResult(result.minutes, result.xp)}${limited(result) ? ` ${m.focusLimit}` : ''}`;
