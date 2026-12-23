import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../exams/api';
import { clearQueue, enqueue, flushQueue } from './save-queue';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 22);
let store: Map<string, string>;
let user: string | undefined;
const stored = () => JSON.parse(store.get('qm:progress') ?? '[]') as { lessonId: string }[];
const saved: ApiResult<unknown> = { ok: true, status: 200, body: {} };
const refused = (status: number): ApiResult<unknown> => ({ ok: false, problem: { status } });

beforeEach(() => {
  store = new Map();
  user = 'ME';
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubGlobal('fetch', vi.fn(async () => (user === undefined ? Promise.reject(new TypeError('offline')) : Response.json({ userId: user }))));
});
afterEach(() => vi.unstubAllGlobals());

describe('the queue of unsaved lessons', () => {
  it('keeps only the lesson, its seconds, the student and the time, once per lesson with its longest time', async () => {
    await enqueue('L1', 10, NOW);
    expect(await enqueue('L1', 95, NOW)).toBe(true);
    await enqueue('L1', 5, NOW);
    expect(stored()).toEqual([{ lessonId: 'L1', timeSpentSec: 95, userId: 'ME', at: NOW }]);
  });

  it('keeps nothing when the student is unknown or the browser blocks storage', async () => {
    user = undefined;
    expect(await enqueue('L1', 95, NOW)).toBe(false);
    user = 'ME';
    vi.stubGlobal('localStorage', undefined);
    expect(await enqueue('L1', 95, NOW)).toBe(false);
    expect(store.size).toBe(0);
  });

  it('calls nothing when nothing waits', async () => {
    const send = vi.fn(async () => saved);
    await flushQueue(send, NOW);
    expect(send).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each<[string, ApiResult<unknown>, number]>([
    ['drops a saved lesson', saved, 0],
    ['drops a lesson the server refuses', refused(404), 0],
    ['keeps it while the server fails', refused(503), 1],
    ['keeps it while there are too many requests', refused(429), 1],
    ['keeps it when the session has ended', refused(401), 1],
  ])('%s', async (_name, result, left) => {
    await enqueue('L1', 95, NOW);
    const send = vi.fn(async () => result);
    await flushQueue(send, NOW + DAY);
    expect(send).toHaveBeenCalledExactlyOnceWith('L1', 95);
    expect(stored()).toHaveLength(left);
  });

  it("never sends another student's lesson, and deletes it", async () => {
    await enqueue('L1', 95, NOW);
    user = 'SOMEONE_ELSE';
    const send = vi.fn(async () => saved);
    await flushQueue(send, NOW);
    expect(send).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
  });

  it('deletes a lesson after 7 days, also when signed out', async () => {
    await enqueue('L1', 95, NOW);
    user = undefined;
    const send = vi.fn(async () => saved);
    await flushQueue(send, NOW + 7 * DAY - 1);
    expect(stored()).toHaveLength(1);
    await flushQueue(send, NOW + 7 * DAY);
    expect(store.size).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps a lesson that another tab adds while it sends', async () => {
    await enqueue('L1', 95, NOW);
    await flushQueue(async () => {
      await enqueue('L2', 30, NOW);
      return saved;
    }, NOW);
    expect(stored().map((e) => e.lessonId)).toEqual(['L2']);
  });

  it('survives a damaged entry, and is empty after sign-out', async () => {
    store.set('qm:progress', '[null,{"lessonId":1}]');
    await flushQueue(async () => saved, NOW);
    await enqueue('L1', 95, NOW);
    expect(stored()).toHaveLength(1);
    clearQueue();
    expect(store.size).toBe(0);
  });
});
