import type { ProfileComponents } from '@qmath/contracts/api';
import type { ApiResult, Problem } from '../exams/api';
import { call } from '../exercises/api';
import { clearDrafts } from '../notes/drafts';

/** A completed lesson that could not be saved. It names its student, so no other account on this browser sends it. */
interface Entry {
  lessonId: string;
  timeSpentSec: number;
  userId: string;
  at: number;
}
type Send = (lessonId: string, timeSpentSec: number) => Promise<ApiResult<unknown>>;

const KEY = 'qm:progress';
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

const isEntry = (v: unknown): v is Entry => {
  const e = v as Partial<Entry> | null;
  return typeof e?.lessonId === 'string' && typeof e.userId === 'string' && typeof e.timeSpentSec === 'number' && typeof e.at === 'number';
};

// Reading or writing localStorage throws when the browser blocks it or it is full: then nothing is queued.
function read(): Entry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
  } catch {
    return [];
  }
}

function write(entries: Entry[]): boolean {
  try {
    if (entries.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

/** Who is signed in, for a static page. */
export const me = () => call<ProfileComponents['schemas']['Profile']>('/profile/v1/me', { signal: AbortSignal.timeout(10_000) });

/** Worth sending later: the network, a rate limit or the server failed, not the request. */
export const canWait = ({ status }: Problem) => status === 0 || status === 429 || status >= 500;

/** On sign-out and account deletion: the lessons that wait, and in this tab the notes that are not saved. */
export const clearQueue = () => {
  clearDrafts();
  write([]);
};

export const dequeue = (lessonId: string) => {
  const entries = read();
  if (entries.some((e) => e.lessonId === lessonId)) write(entries.filter((e) => e.lessonId !== lessonId));
};

/**
 * False when it could not be kept: fully offline, nobody can say whose it is.
 * shortcut: `me` is asked after the retries, so switching accounts in another tab meanwhile names the wrong student; ask at the press if that ever matters.
 */
export async function enqueue(lessonId: string, timeSpentSec: number, now = Date.now()): Promise<boolean> {
  const who = await me();
  if (!who.ok || typeof who.body.userId !== 'string') return false;
  const { userId } = who.body;
  const entries = read();
  const before = entries.find((e) => e.lessonId === lessonId && e.userId === userId);
  return write([...entries.filter((e) => e.lessonId !== lessonId), { lessonId, timeSpentSec: Math.max(timeSpentSec, before?.timeSpentSec ?? 0), userId, at: now }]);
}

/** Sends what waits, once each, and drops what is sent, refused, older than 7 days or another student's. */
export async function flushQueue(send: Send, now = Date.now()): Promise<void> {
  const stored = read();
  if (stored.length === 0) return;
  const fresh = stored.filter((e) => now - e.at < KEEP_MS);
  write(fresh);
  if (fresh.length === 0) return;
  const who = await me();
  if (!who.ok || typeof who.body.userId !== 'string') return;
  const { userId } = who.body;
  write(read().filter((e) => e.userId === userId));
  await Promise.all(
    fresh
      .filter((e) => e.userId === userId)
      .map(async (e) => {
        const sent = await send(e.lessonId, e.timeSpentSec);
        if (sent.ok || (sent.problem.status !== 401 && !canWait(sent.problem))) dequeue(e.lessonId);
      }),
  );
}
