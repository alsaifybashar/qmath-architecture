import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import type { ApiResult } from '../exams/api';
import { examMessages } from '../exams/messages';
import { call, latestAttempts, pollAttempt, pollUntilGraded, resume, shownOf, withRetry, type Attempt } from './api';
import { exerciseMessages, problemText, resultLine } from './messages';

const attempt = (status: Attempt['status'], extra: Partial<Attempt> = {}): ApiResult<Attempt> => ({
  ok: true,
  status: 200,
  body: { attemptId: 'A1', exerciseId: 'E1', status, submittedAt: '2026-12-18T10:00:00Z', ...extra },
});
const failure = (status: number): ApiResult<Attempt> => ({ ok: false, problem: { status } });

/** A fake clock: each wait moves it forward at once and records the delay. */
function clock() {
  let t = 0;
  const waits: number[] = [];
  return {
    waits,
    now: () => t,
    wait: async (ms: number) => {
      waits.push(ms);
      t += ms;
    },
  };
}

describe('pollUntilGraded', () => {
  it('backs off 2, 4, 8, 16, 30 s and stops at the graded attempt', async () => {
    const c = clock();
    const replies = [attempt('GRADING_AI'), attempt('GRADING_AI'), attempt('GRADING_DEFERRED'), attempt('GRADING_AI'), attempt('GRADED', { correct: true, solution: 'x = 2' })];
    const get = vi.fn(async () => replies.shift() ?? failure(500));
    const end = await pollUntilGraded('A1', new AbortController().signal, get, c.wait, c.now);
    expect(end).toEqual(attempt('GRADED', { correct: true, solution: 'x = 2' }));
    expect(c.waits).toEqual([2_000, 4_000, 8_000, 16_000, 30_000]);
  });

  it('ends on NOT_GRADED, which the AI could not grade (ADR-0047)', async () => {
    const c = clock();
    const end = await pollUntilGraded('A1', new AbortController().signal, async () => attempt('NOT_GRADED', { solution: 's' }), c.wait, c.now);
    expect(end).toEqual(attempt('NOT_GRADED', { solution: 's' }));
  });

  it('keeps polling through network errors and 5xx, and stops at a 4xx', async () => {
    const c = clock();
    const replies = [failure(0), failure(503), failure(404)];
    const get = vi.fn(async () => replies.shift() ?? attempt('GRADED'));
    expect(await pollUntilGraded('A1', new AbortController().signal, get, c.wait, c.now)).toEqual(failure(404));
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('gives up within 5 minutes when grading has not finished', async () => {
    const c = clock();
    const get = vi.fn(async () => attempt('GRADING_AI'));
    expect(await pollUntilGraded('A1', new AbortController().signal, get, c.wait, c.now)).toBeUndefined();
    expect(c.now()).toBeLessThanOrEqual(300_000);
    expect(c.waits.at(-1)).toBe(30_000);
    expect(get).toHaveBeenCalledTimes(c.waits.length);
  });

  it('stops without another request once aborted', async () => {
    const c = clock();
    const controller = new AbortController();
    const get = vi.fn(async () => (controller.abort(), attempt('GRADING_AI')));
    expect(await pollUntilGraded('A1', controller.signal, get, c.wait, c.now)).toBeUndefined();
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe('pollAttempt', () => {
  const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  let answers: (() => Response)[];
  let asked: number;
  beforeEach(() => {
    vi.useFakeTimers();
    asked = 0;
    vi.stubGlobal('fetch', async () => (asked++, (answers.shift() ?? (() => Response.json({ attemptId: 'A1', status: 'GRADING_AI' })))()));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks once for all who wait, goes on while one of them does, and starts anew after its end', async () => {
    answers = [];
    const [one, two, three] = [new AbortController(), new AbortController(), new AbortController()];
    const first = pollAttempt('A1', one.signal);
    const second = pollAttempt('A1', two.signal);
    await later(2_000);
    expect(asked).toBe(1);
    one.abort();
    answers = [() => Response.json({ attemptId: 'A1', status: 'GRADED' })];
    await later(4_000);
    expect(asked).toBe(2);
    expect(await second).toMatchObject({ ok: true, body: { status: 'GRADED' } });
    expect(await first).toEqual(await second);

    void pollAttempt('A1', three.signal);
    await later(2_000);
    expect(asked).toBe(3);
    three.abort();
    await later(60_000);
    expect(asked).toBe(3);
  });
});

describe('withRetry', () => {
  const ok = attempt('GRADED');
  const fail = (status: number, code?: string): ApiResult<Attempt> => ({ ok: false, problem: { status, ...(code ? { code } : {}) } });

  it('retries network errors, 5xx and an in-progress duplicate after 2 then 4 s', async () => {
    const waits: number[] = [];
    const replies = [fail(0), fail(409, 'CONFLICT'), ok];
    const request = vi.fn(async () => replies.shift() ?? ok);
    expect(await withRetry(request, async (ms) => void waits.push(ms))).toEqual(ok);
    expect(waits).toEqual([2_000, 4_000]);
  });

  it('gives up after two retries with the last failure', async () => {
    const request = vi.fn(async () => fail(502));
    expect(await withRetry(request, async () => undefined)).toEqual(fail(502));
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('does not retry maintenance or a definite refusal', async () => {
    for (const reply of [fail(503, 'MAINTENANCE'), fail(400, 'VALIDATION_FAILED'), fail(403, 'TIER_REQUIRED')]) {
      const request = vi.fn(async () => reply);
      expect(await withRetry(request, async () => undefined)).toEqual(reply);
      expect(request).toHaveBeenCalledTimes(1);
    }
  });
});

describe('shownOf', () => {
  it('reads a synchronous grade as GRADED with its solution', () => {
    expect(shownOf({ status: 200, body: { correct: false, score: 0, maxScore: 1, feedback: 'Not correct.', solution: 'Step 1' } })).toEqual({
      status: 'GRADED',
      correct: false,
      score: 0,
      maxScore: 1,
      feedback: 'Not correct.',
      solution: 'Step 1',
    });
  });

  it('keeps UNDETERMINED from a 200 for an answer that could not be read', () => {
    expect(shownOf({ status: 200, body: { status: 'UNDETERMINED', correct: false, score: 0, maxScore: 1, feedback: 'Unreadable.', solution: 'Step 1' } })).toMatchObject({ status: 'UNDETERMINED', score: 0 });
  });

  it('keeps the attempt to poll and the solution from a 202', () => {
    expect(shownOf({ status: 202, body: { attemptId: 'A1', status: 'GRADING_AI', solution: 'Step 1' } })).toEqual({ attemptId: 'A1', status: 'GRADING_AI', solution: 'Step 1' });
  });
});

describe('resultLine', () => {
  const m = exerciseMessages('en');
  const e = examMessages('en');

  it('says right or wrong with the points, which no line break splits', () => {
    expect(resultLine(m, e, { status: 'GRADED', correct: true, score: 1, maxScore: 1 })).toBe('Correct · 1\u00a0/\u00a01\u00a0points');
    expect(resultLine(m, e, { status: 'GRADED', correct: false, score: 2, maxScore: 5 })).toBe('Not correct · 2\u00a0/\u00a05\u00a0points');
  });

  it('shows grading, not graded and unreadable states', () => {
    expect(resultLine(m, e, { status: 'GRADING_AI' })).toBe(m.grading);
    expect(resultLine(m, e, { status: 'GRADING_DEFERRED' })).toBe(m.grading);
    expect(resultLine(m, e, { status: 'NOT_GRADED' })).toBe('Not graded, see the solution');
    expect(resultLine(m, e, { status: 'UNDETERMINED' })).toBe('Answer could not be read');
  });
});

describe('exercise messages', () => {
  it('has every string in both locales', () => {
    const [en, sv] = LOCALES.map(exerciseMessages);
    expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
  });

  it('maps problems to a short notice, preferring the server maintenance text', () => {
    const m = exerciseMessages('sv');
    expect(problemText(m, 'sv', { status: 503, code: 'MAINTENANCE', message: { en: 'x', sv: 'Tillbaka 10:00' } }, m.checkFailed)).toBe('Tillbaka 10:00');
    expect(problemText(m, 'sv', { status: 503, code: 'MAINTENANCE' }, m.checkFailed)).toBe(m.maintenance);
    expect(problemText(m, 'sv', { status: 403, code: 'TIER_REQUIRED' }, m.checkFailed)).toBe(m.premiumRequired);
    expect(problemText(m, 'sv', { status: 401 }, m.checkFailed)).toBe(m.signedOut);
    expect(problemText(m, 'sv', { status: 429, code: 'QUOTA_EXCEEDED' }, m.checkFailed)).toBe(m.tooMany);
    expect(problemText(m, 'sv', { status: 0 }, m.loadFailed)).toBe(m.loadFailed);
  });
});

describe('call', () => {
  it('sends same-origin requests under /api with the Idempotency-Key and reads problem+json', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{"code":"TIER_REQUIRED"}', { status: 403 }));
    const init = { method: 'POST', headers: { 'idempotency-key': 'k1' }, body: '{"answer":1}' };
    expect(await call('/exams/v1/exercises/E1/attempts', init, fetchImpl)).toEqual({ ok: false, problem: { status: 403, code: 'TIER_REQUIRED' } });
    const [url, sent] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/exams/v1/exercises/E1/attempts');
    expect(sent).toMatchObject({ credentials: 'same-origin', headers: { 'content-type': 'application/json', 'idempotency-key': 'k1' } });
  });

  it('turns a 2xx whose body is not JSON into a failure, so nothing reads an empty body', async () => {
    expect(await call('/x', {}, vi.fn<typeof fetch>(async () => new Response('<html>portal</html>', { status: 200 })))).toEqual({ ok: false, problem: { status: 0 } });
  });

  it('turns a network failure into status 0 instead of throwing', async () => {
    expect(await call('/x', {}, vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }))).toEqual({ ok: false, problem: { status: 0 } });
  });
});

describe('latest results after a reload', () => {
  afterEach(() => vi.unstubAllGlobals());
  const at = (exerciseId: string, status: Attempt['status'], extra: Partial<Attempt> = {}): Attempt => ({
    attemptId: `A-${exerciseId}`,
    exerciseId,
    status,
    submittedAt: '2026-12-18T10:00:00Z',
    ...extra,
  });
  const soon = Date.parse('2026-12-18T10:01:00Z');
  /** Serves the latest route from `pages`, keyed by the cursor it was asked for ('' for the first page). */
  const serve = (pages: Record<string, { items: Attempt[]; nextCursor: string | null }>) => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      const page = pages[new URL(String(url), 'http://x').searchParams.get('cursor') ?? ''];
      return new Response(JSON.stringify(page), { status: page ? 200 : 404 });
    });
    vi.stubGlobal('fetch', fetchImpl);
    return fetchImpl;
  };

  it('seeds each exercise from its latest attempt with the grade, feedback, AI steps and solution', async () => {
    const graded = at('E1', 'GRADED', { correct: false, score: 1, maxScore: 3, feedback: 'Check step 2.', steps: [{ step: 'Expand', awarded: 1, maxScore: 2 }], solution: 'x = 2' });
    const fetchImpl = serve({ '': { items: [graded], nextCursor: null } });
    const found = await latestAttempts('L1');
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/exams/v1/lessons/L1/exercise-attempts/latest?limit=50');
    expect(resume(found.get('E1'), false, soon)).toEqual({ shown: graded, poll: undefined, stillGrading: false });
    expect(resultLine(exerciseMessages('en'), examMessages('en'), graded)).toBe('Not correct · 1\u00a0/\u00a03\u00a0points');
    // An exercise without an attempt starts empty.
    expect(resume(found.get('E2'), false)).toBeUndefined();
  });

  it('follows nextCursor until it is null', async () => {
    const fetchImpl = serve({
      '': { items: [at('E1', 'GRADED')], nextCursor: 'c/1' },
      'c/1': { items: [at('E2', 'NOT_GRADED')], nextCursor: 'c2' },
      c2: { items: [at('E3', 'UNDETERMINED')], nextCursor: null },
    });
    expect([...(await latestAttempts('L1')).keys()]).toEqual(['E1', 'E2', 'E3']);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      '/api/exams/v1/lessons/L1/exercise-attempts/latest?limit=50',
      '/api/exams/v1/lessons/L1/exercise-attempts/latest?limit=50&cursor=c%2F1',
      '/api/exams/v1/lessons/L1/exercise-attempts/latest?limit=50&cursor=c2',
    ]);
  });

  it('stops after 4 pages when the cursor never ends, and at a page without nextCursor', async () => {
    const get = vi.fn(async () => ({ ok: true as const, status: 200, body: { items: [], nextCursor: 'again' } }));
    expect((await latestAttempts('L1', get)).size).toBe(0);
    expect(get).toHaveBeenCalledTimes(4);
    const once = vi.fn<typeof fetch>(async () => new Response('{"items":[]}', { status: 200 }));
    vi.stubGlobal('fetch', once);
    await latestAttempts('L1');
    expect(once).toHaveBeenCalledTimes(1);
  });

  it('resumes polling an attempt still being graded', async () => {
    const pending = at('E1', 'GRADING_AI', { solution: 'x = 2' });
    serve({ '': { items: [pending, at('E2', 'GRADING_DEFERRED')], nextCursor: null } });
    const found = await latestAttempts('L1');
    expect(resume(found.get('E1'), false, soon)?.poll).toBe('A-E1');
    expect(resume(found.get('E2'), false, soon)?.poll).toBe('A-E2');
  });

  it('offers Refresh at once, without polling, for an attempt still grading past the 5-minute window', () => {
    const stale = at('E1', 'GRADING_DEFERRED');
    expect(resume(stale, false, Date.parse('2026-12-18T10:05:00Z'))).toEqual({ shown: stale, poll: undefined, stillGrading: true });
    expect(resume(stale, false, Date.parse('2026-12-18T10:04:59Z'))).toEqual({ shown: stale, poll: 'A-E1', stillGrading: false });
  });

  it('treats a network error, 503 MAINTENANCE, a 401 or an unreadable 200 as no earlier result, without retrying', async () => {
    const offline = vi.fn<typeof fetch>(async () => {
      throw new TypeError('offline');
    });
    vi.stubGlobal('fetch', offline);
    expect((await latestAttempts('L1')).size).toBe(0);
    expect(offline).toHaveBeenCalledTimes(1);
    for (const [status, body] of [[503, '{"code":"MAINTENANCE"}'], [401, '{"code":"UNAUTHENTICATED"}'], [500, 'oops'], [200, 'oops']] as const) {
      const down = vi.fn<typeof fetch>(async () => new Response(body, { status }));
      vi.stubGlobal('fetch', down);
      const found = await latestAttempts('L1');
      expect(found.size).toBe(0);
      expect(resume(found.get('E1'), false)).toBeUndefined();
      expect(down).toHaveBeenCalledTimes(1);
    }
  });

  it('keeps the pages read before a failure', async () => {
    serve({ '': { items: [at('E1', 'GRADED')], nextCursor: 'gone' } });
    expect([...(await latestAttempts('L1')).keys()]).toEqual(['E1']);
  });

  it('lets an answer checked on this page replace the seeded result', () => {
    expect(resume(at('E1', 'GRADED', { correct: false }), true)).toBeUndefined();
    expect(resume(at('E1', 'GRADING_AI'), true)).toBeUndefined();
  });
});
