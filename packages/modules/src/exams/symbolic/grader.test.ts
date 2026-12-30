import { describe, expect, it } from 'vitest';
import { GraderUnavailableError, httpSymbolicGrader } from './grader.js';

const request = { answer: 'x*x', answerKey: 'x^2', tolerance: null, units: null };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function grader(responses: (Response | Error)[], clock = { t: 0 }) {
  const sent: { url: string; init: RequestInit }[] = [];
  const g = httpSymbolicGrader({
    url: 'https://grader.test/',
    secret: 'grader-secret',
    now: () => clock.t,
    fetch: (async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      const next = responses.shift() ?? json(200, { verdict: 'CORRECT', reason: null });
      if (next instanceof Error) throw next;
      return next;
    }) as typeof fetch,
  });
  return { g, sent, clock };
}

describe('httpSymbolicGrader', () => {
  it('posts the request with the secret and correlation ID, and returns the verdict', async () => {
    const { g, sent } = grader([json(200, { verdict: 'INCORRECT', reason: 'WRONG_UNIT' })]);
    expect(await g.grade(request, 'corr-1')).toEqual({ verdict: 'INCORRECT', reason: 'WRONG_UNIT' });
    expect(sent[0]?.url).toBe('https://grader.test/api/grade');
    expect(sent[0]?.init.headers).toMatchObject({ authorization: 'Bearer grader-secret', 'x-correlation-id': 'corr-1' });
    expect(JSON.parse(String(sent[0]?.init.body))).toEqual(request);
  });

  it('returns which typical error matched, and nothing when none did', async () => {
    const { g } = grader([json(200, { verdict: 'INCORRECT', reason: null, matched: 0 }), json(200, { verdict: 'INCORRECT', reason: null, matched: null })]);
    expect(await g.grade(request, 'c')).toEqual({ verdict: 'INCORRECT', reason: null, matched: 0 });
    expect(await g.grade(request, 'c')).toEqual({ verdict: 'INCORRECT', reason: null });
  });

  it('treats a timeout, 429 and 5xx as unavailable and opens the breaker after 5 in a row for 30 s', async () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    const { g, sent, clock } = grader([timeout, json(503, {}), json(429, {}), json(500, {}), json(502, {})]);
    for (let i = 0; i < 5; i++) await expect(g.grade(request, 'c')).rejects.toBeInstanceOf(GraderUnavailableError);
    expect(g.available()).toBe(false);
    await expect(g.grade(request, 'c')).rejects.toThrow('breaker open');
    expect(sent).toHaveLength(5);
    clock.t = 30_000;
    expect(g.available()).toBe(true);
    expect(await g.grade(request, 'c')).toEqual({ verdict: 'CORRECT', reason: null });
  });

  it('resets the failure count on success', async () => {
    const { g } = grader([json(503, {}), json(503, {}), json(503, {}), json(503, {}), json(200, { verdict: 'CORRECT' }), json(503, {})]);
    for (let i = 0; i < 4; i++) await expect(g.grade(request, 'c')).rejects.toThrow();
    await g.grade(request, 'c');
    await expect(g.grade(request, 'c')).rejects.toBeInstanceOf(GraderUnavailableError);
    expect(g.available()).toBe(true);
  });

  it('fails without opening the breaker on our own errors and on a reply with no verdict', async () => {
    const { g } = grader([json(400, {}), json(401, {}), json(200, { verdict: 'MAYBE' }), json(400, {}), json(400, {})]);
    for (let i = 0; i < 5; i++) {
      const error = await g.grade(request, 'c').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(GraderUnavailableError);
    }
    expect(g.available()).toBe(true);
  });
});
