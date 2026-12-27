import type { GamificationComponents } from '@qmath/contracts/api';
import { useEffect, useReducer, useSyncExternalStore } from 'react';
import type { ApiResult } from '../../exams/api';
import { pollDelay } from '../../exams/clock';
import { call } from '../../exercises/api';
import type { Island } from '../layout';
import type { IslandMessages } from '../messages';

type Schemas = GamificationComponents['schemas'];
type Session = Schemas['FocusSession'];
type FocusResult = Schemas['FocusResult'];

interface State {
  /** As the server last reported it. */
  island?: Island;
  session?: Session | undefined;
  /** What the last session gave, until the student starts another or leaves the page. */
  result?: FocusResult | undefined;
  /** After a right answer: XP is on its way, that many came, or none did. */
  xp?: 'coming' | 'none' | number | undefined;
}

const PATH = '/gamification/v1';
const TIMEOUT_MS = 10_000;
/** A device clock that is off by more than this is corrected. The `date` header has whole seconds and is a little old. */
const CLOCK_OFF_MS = 5_000;
const SETTLE_TRIES = 6;
/** Events take about ten seconds. */
const ASK_AFTER_MS = [5_000, 7_000, 10_000, 18_000];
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
let asking = 0;
let base: Island | undefined;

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
    state = EMPTY;
    loading = settling = base = undefined;
    changes++;
    asking++;
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const timed: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const off = Date.parse(response.headers.get('date') ?? '') - Date.now();
  if (!Number.isNaN(off)) clockOff = Math.abs(off) > CLOCK_OFF_MS ? off : 0;
  return response;
};
const ask = <T>(path: string, init: RequestInit = {}) => call<T>(`${PATH}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }, timed);

/** Reads the island of this week, once for all who ask at the same time. A session whose time is up is settled by it. */
export function loadIsland(): Promise<ApiResult<Island>> {
  if (loading) return loading;
  const before = changes;
  const request = ask<Island>('/island').then((r) => {
    if (loading === request) loading = undefined;
    if (r.ok && before === changes) {
      const last = state.session?.sessionId;
      set({ island: r.body, session: r.body.focus });
      if (last !== undefined && last !== r.body.focus?.sessionId) void endFocus(last);
    }
    return r;
  });
  return (loading = request);
}

/** What the student changed is newer than any report on its way. */
function changed() {
  changes++;
  loading = undefined;
}

export async function startFocus(minutes: Schemas['FocusSessionCreate']['minutes'], topicId: string | undefined): Promise<'started' | 'running' | 'failed'> {
  const r = await ask<Session>('/focus-sessions', { method: 'POST', body: JSON.stringify({ minutes, ...(topicId ? { topicId } : {}) }) });
  changed();
  if (r.ok) {
    set({ session: r.body, result: undefined });
    return 'started';
  }
  // Another one runs, or the answer was lost on its way back: the island has it in both cases.
  await loadIsland();
  if (!state.session) return 'failed';
  return r.problem.status === 409 ? 'running' : 'started';
}

/** Ends a session early, or asks what a settled one gave: the server answers the same each time. */
export async function endFocus(sessionId: string): Promise<boolean> {
  const r = await ask<FocusResult>(`/focus-sessions/${encodeURIComponent(sessionId)}/end`, { method: 'POST' });
  if (!r.ok && r.problem.status !== 404) return false;
  changed();
  set({ ...(state.session?.sessionId === sessionId ? { session: undefined } : {}), ...(r.ok ? { result: r.body } : {}) });
  await loadIsland();
  return true;
}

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
 * never ends it, which could cost the last minute. After the last try the next visit shows the XP.
 */
async function settle({ sessionId }: Session) {
  if (settling === sessionId) return;
  settling = sessionId;
  for (let n = 0; n < SETTLE_TRIES && state.session?.sessionId === sessionId; n++) {
    await loadIsland();
    await sleep(pollDelay(n));
  }
}

/**
 * After a right answer: shows that XP is on its way, then by how much `GET /island` went up. It asks four times at most
 * and nothing waits for it. Without the shell, or with gamification off, nobody shows it and nothing is asked.
 */
export async function expectXp() {
  if (listeners.size === 0) return;
  const run = ++asking;
  // A second right answer starts the asking again, and counts on from what the student has seen.
  if (state.xp !== 'coming') base = state.island;
  set({ xp: base && 'coming' });
  for (const wait of base ? ASK_AFTER_MS : [0, ...ASK_AFTER_MS.slice(0, -1)]) {
    await sleep(wait);
    if (run !== asking) return;
    const r = await loadIsland();
    if (run !== asking) return;
    if (!r.ok) {
      set({ xp: undefined });
      continue;
    }
    const gained = base ? r.body.xp - (base.weekStart === r.body.weekStart ? base.xp : 0) : 0;
    base ??= r.body;
    set({ xp: gained > 0 ? gained : 'coming' });
    if (gained > 0) break;
  }
  if (state.xp === 'coming') set({ xp: 'none' });
  await sleep(XP_SHOWN_MS);
  if (run === asking) set({ xp: undefined });
}

/** The student left the page of the exercise. */
export function stopXp() {
  asking++;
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
    }, 1000);
    return () => clearInterval(timer);
  }, [session]);
  return session && secondsLeft(session);
}

/** The daily limit took some or all of the XP: the rule is 1 XP for every 3 minutes (ADR-0059). */
export const limited = ({ minutes, xp }: FocusResult) => xp < Math.floor(minutes / 3);
export const resultText = (m: IslandMessages, result: FocusResult) => `${m.focusResult(result.minutes, result.xp)}${limited(result) ? ` ${m.focusLimit}` : ''}`;
