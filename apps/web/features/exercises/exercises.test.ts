import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import type { ApiResult } from '../exams/api';
import { examMessages } from '../exams/messages';
import { call, pollAttempt, shownOf, withRetry, type Attempt } from './api';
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

describe('pollAttempt', () => {
  it('backs off 2, 4, 8, 16, 30 s and stops at the graded attempt', async () => {
    const c = clock();
    const replies = [attempt('GRADING_AI'), attempt('GRADING_AI'), attempt('GRADING_DEFERRED'), attempt('GRADING_AI'), attempt('GRADED', { correct: true, solution: 'x = 2' })];
    const get = vi.fn(async () => replies.shift() ?? failure(500));
    const end = await pollAttempt('A1', new AbortController().signal, get, c.wait, c.now);
    expect(end).toEqual(attempt('GRADED', { correct: true, solution: 'x = 2' }));
    expect(c.waits).toEqual([2_000, 4_000, 8_000, 16_000, 30_000]);
  });

  it('ends on NOT_GRADED, which the AI could not grade (ADR-0047)', async () => {
    const c = clock();
    const end = await pollAttempt('A1', new AbortController().signal, async () => attempt('NOT_GRADED', { solution: 's' }), c.wait, c.now);
    expect(end).toEqual(attempt('NOT_GRADED', { solution: 's' }));
  });

  it('keeps polling through network errors and 5xx, and stops at a 4xx', async () => {
    const c = clock();
    const replies = [failure(0), failure(503), failure(404)];
    const get = vi.fn(async () => replies.shift() ?? attempt('GRADED'));
    expect(await pollAttempt('A1', new AbortController().signal, get, c.wait, c.now)).toEqual(failure(404));
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('gives up within 5 minutes when grading has not finished', async () => {
    const c = clock();
    const get = vi.fn(async () => attempt('GRADING_AI'));
    expect(await pollAttempt('A1', new AbortController().signal, get, c.wait, c.now)).toBeUndefined();
    expect(c.now()).toBeLessThanOrEqual(300_000);
    expect(c.waits.at(-1)).toBe(30_000);
    expect(get).toHaveBeenCalledTimes(c.waits.length);
  });

  it('stops without another request once aborted', async () => {
    const c = clock();
    const controller = new AbortController();
    const get = vi.fn(async () => (controller.abort(), attempt('GRADING_AI')));
    expect(await pollAttempt('A1', controller.signal, get, c.wait, c.now)).toBeUndefined();
    expect(get).toHaveBeenCalledTimes(1);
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

  it('keeps the attempt to poll and the solution from a 202', () => {
    expect(shownOf({ status: 202, body: { attemptId: 'A1', status: 'GRADING_AI', solution: 'Step 1' } })).toEqual({ attemptId: 'A1', status: 'GRADING_AI', solution: 'Step 1' });
  });
});

describe('resultLine', () => {
  const m = exerciseMessages('en');
  const e = examMessages('en');

  it('says right or wrong with the points', () => {
    expect(resultLine(m, e, { status: 'GRADED', correct: true, score: 1, maxScore: 1 })).toBe('Correct · 1 / 1 points');
    expect(resultLine(m, e, { status: 'GRADED', correct: false, score: 2, maxScore: 5 })).toBe('Not correct · 2 / 5 points');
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

  it('turns a network failure into status 0 instead of throwing', async () => {
    expect(await call('/x', {}, vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }))).toEqual({ ok: false, problem: { status: 0 } });
  });
});
