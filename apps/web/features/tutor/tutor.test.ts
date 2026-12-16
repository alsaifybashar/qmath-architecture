import { encodeFrame, happyPathFrames, midStreamErrorFrames, sampleMeta, sampleRequest, type StreamFrame } from '@qmath/contracts/tutor-stream';
import { describe, expect, it, vi } from 'vitest';
import type { Locale } from '../../i18n/config';
import { ask, call, contextFrom, exhausted, type Quota } from './api';
import { problemText, tutorMessages } from './messages';

const encoder = new TextEncoder();

/** A streaming body that yields each chunk on its own tick, so frames arrive one at a time. */
function sse(chunks: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const chunk of chunks) {
        await new Promise((r) => setTimeout(r, 0));
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}

const problem = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/problem+json' } });

describe('ask', () => {
  it('posts the question as SSE and hands over each frame as it arrives', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sse(happyPathFrames.map(encodeFrame)));
    const frames: StreamFrame[] = [];
    expect(await ask('conv_1', sampleRequest, (f) => frames.push(f), { fetchImpl })).toEqual({ ok: true });
    expect(frames.map((f) => f.event)).toEqual(['meta', 'delta', 'ping', 'delta', 'done']);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/tutor/v1/conversations/conv_1/messages');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({ accept: 'text/event-stream', 'content-type': 'application/json' });
    expect(JSON.parse(String(init?.body))).toEqual(sampleRequest);
  });

  it('delivers a mid-stream error frame and ends cleanly', async () => {
    const frames: StreamFrame[] = [];
    const result = await ask('c', sampleRequest, (f) => frames.push(f), { fetchImpl: async () => sse(midStreamErrorFrames.map(encodeFrame)) });
    expect(result).toEqual({ ok: true });
    expect(frames.at(-1)?.event).toBe('error');
  });

  it('returns the pre-stream problem with its code, bilingual message and reset time', async () => {
    const fetchImpl = async () =>
      problem(429, { code: 'QUOTA_EXCEEDED', message: { en: 'Quota', sv: 'Kvot' }, extra: { scope: 'daily', resetsAt: '2026-12-17T00:00:00+01:00' } });
    const onFrame = vi.fn();
    expect(await ask('c', sampleRequest, onFrame, { fetchImpl })).toEqual({
      ok: false,
      problem: { status: 429, code: 'QUOTA_EXCEEDED', message: { en: 'Quota', sv: 'Kvot' }, resetsAt: '2026-12-17T00:00:00+01:00' },
    });
    expect(onFrame).not.toHaveBeenCalled();
  });

  it('turns a network failure, a stream cut short and a malformed frame into status 0', async () => {
    const offline = async () => {
      throw new TypeError('offline');
    };
    expect(await ask('c', sampleRequest, () => {}, { fetchImpl: offline })).toEqual({ ok: false, problem: { status: 0 } });
    const cut = async () => sse([encodeFrame(sampleMeta), encodeFrame({ event: 'delta', data: { text: 'Deri' } })]);
    expect(await ask('c', sampleRequest, () => {}, { fetchImpl: cut })).toEqual({ ok: false, problem: { status: 0 } });
    const garbage = async () => sse(['event: delta\ndata: {not json}\n\n']);
    expect(await ask('c', sampleRequest, () => {}, { fetchImpl: garbage })).toEqual({ ok: false, problem: { status: 0 } });
  });

  it('aborts when no frame arrives within the idle limit', async () => {
    const fetchImpl: typeof fetch = async (_url, init) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(encoder.encode(encodeFrame(sampleMeta)));
            init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
          },
        }),
        { status: 200 },
      );
    const frames: StreamFrame[] = [];
    expect(await ask('c', sampleRequest, (f) => frames.push(f), { fetchImpl, idleMs: 20 })).toEqual({ ok: false, problem: { status: 0 } });
    expect(frames.map((f) => f.event)).toEqual(['meta']);
  });
});

describe('call', () => {
  it('calls the tutor module same-origin and never throws', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{"conversationId":"c1"}', { status: 201 }));
    expect(await call('/conversations', { method: 'POST', body: '{}' }, fetchImpl)).toEqual({ ok: true, body: { conversationId: 'c1' } });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/tutor/v1/conversations');
    expect(fetchImpl.mock.calls[0]?.[1]?.credentials).toBe('same-origin');
    expect(await call('/quota', {}, async () => problem(503, { code: 'MAINTENANCE' }))).toEqual({ ok: false, problem: { status: 503, code: 'MAINTENANCE' } });
    expect(await call('/quota', {}, async () => new Response('<html>', { status: 502 }))).toEqual({ ok: false, problem: { status: 502 } });
  });
});

describe('contextFrom', () => {
  it('reads a lesson context and drops malformed or unknown fields', () => {
    expect(contextFrom({ contextType: 'lesson', contextId: 'les_01J', lessonVersion: '12', sectionId: 'sec-3' })).toEqual({
      contextType: 'lesson',
      contextId: 'les_01J',
      lessonVersion: 12,
      sectionId: 'sec-3',
    });
    expect(contextFrom({ contextType: 'lesson', contextId: 'les_01J', lessonVersion: '-1', sectionId: '<x>' })).toEqual({ contextType: 'lesson', contextId: 'les_01J' });
    expect(contextFrom({ contextType: 'chat', contextId: 'x' })).toBeUndefined();
    expect(contextFrom({ contextType: 'lesson' })).toBeUndefined();
    expect(contextFrom({ contextType: 'lesson', contextId: ['a', 'b'] })).toBeUndefined();
  });
});

describe('exhausted', () => {
  const quota = (daily: number, monthly: number): Quota => ({
    tier: 'free',
    daily: { used: daily, limit: 10 },
    monthly: { used: monthly, limit: 100 },
    grading: { used: 0, limit: 10 },
    globalState: 'normal',
    poolState: 'normal',
    spendSoftCapReached: false,
  });
  it('is true when the daily or monthly allowance is used up', () => {
    expect(exhausted(quota(3, 30))).toBe(false);
    expect(exhausted(quota(10, 30))).toBe(true);
    expect(exhausted(quota(3, 100))).toBe(true);
  });
});

describe('problemText', () => {
  const m = tutorMessages('en');
  it('maps every pre-stream refusal to a notice that keeps the lesson usable', () => {
    expect(problemText(m, 'en', { status: 429, code: 'QUOTA_EXCEEDED' })).toBe(m.quotaExhausted);
    expect(problemText(m, 'en', { status: 503, code: 'TUTOR_BUSY' })).toBe(m.busy);
    expect(problemText(m, 'en', { status: 503, code: 'TUTOR_UNAVAILABLE' })).toBe(m.unavailable);
    expect(problemText(m, 'sv', { status: 503, code: 'MAINTENANCE', message: { en: 'Back at 10', sv: 'Åter kl 10' } })).toBe('Åter kl 10');
    expect(problemText(m, 'en', { status: 503, code: 'MAINTENANCE' })).toBe(m.unavailable);
    expect(problemText(m, 'en', { status: 423, code: 'IN_EXAM' })).toBe(m.inExam);
    expect(problemText(m, 'en', { status: 403, code: 'TIER_REQUIRED' })).toBe(m.tierRequired);
    expect(problemText(m, 'en', { status: 401, code: 'UNAUTHENTICATED' })).toBe(m.signedOut);
    expect(problemText(m, 'en', { status: 409, code: 'CONFLICT' })).toBe(m.conflict);
    expect(problemText(m, 'en', { status: 0 })).toBe(m.unavailable);
    expect(problemText(m, 'en', { status: 400, code: 'VALIDATION_FAILED' })).toBe(m.failed);
  });

  it('has every message in both locales', () => {
    const keys = (l: Locale) => Object.keys(tutorMessages(l)).sort();
    expect(keys('sv')).toEqual(keys('en'));
  });
});
