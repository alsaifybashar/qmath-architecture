import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readBody,
  COMPRESSION_THRESHOLD_BYTES,
  lowerCaseHeaders,
  parseJsonBody,
  problemResponse,
  readJsonBody,
  resolveCorrelationId,
  toResponse,
} from '../src/http.js';
import { ProblemError, problems } from '../src/problem.js';
import { ulid } from '../src/ulid.js';

describe('ulid', () => {
  it('is 26 Crockford characters and sorts by time', () => {
    const a = ulid(1_000_000);
    const b = ulid(2_000_000);
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(a < b).toBe(true);
  });
});

describe('correlation id', () => {
  it('accepts a harmless client value', () => {
    expect(resolveCorrelationId({ 'x-correlation-id': '01JF0000000000000000000000' })).toBe('01JF0000000000000000000000');
    expect(resolveCorrelationId({ 'x-correlation-id': 'web-1234_abc.def' })).toBe('web-1234_abc.def');
  });

  it.each(['short', '_leading-underscore', '.leading-dot', '-leading-dash', 'has spaces in it', 'x'.repeat(65), 'line\nbreak-injection', '<script>alert(1)</script>'])(
    'generates a ULID instead of %j',
    (value) => {
      expect(resolveCorrelationId({ 'x-correlation-id': value })).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    },
  );

  it('generates one when absent', () => {
    expect(resolveCorrelationId({})).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });
});

describe('request parsing', () => {
  it('lower-cases header names from records and Web Headers', () => {
    expect(lowerCaseHeaders({ 'Accept-Language': 'sv', X: undefined })).toEqual({ 'accept-language': 'sv' });
    expect(lowerCaseHeaders(null)).toEqual({});
    expect(lowerCaseHeaders(new Headers({ 'X-Correlation-Id': 'abc' }))).toEqual({ 'x-correlation-id': 'abc' });
  });

  it('parses JSON bodies from text and from a Request', async () => {
    expect(parseJsonBody('{"a":1}')).toEqual({ a: 1 });
    const request = new Request('https://qmath.invalid/api/exams/v1/exams', { method: 'POST', body: '{"a":2}' });
    expect(await readJsonBody(request)).toEqual({ a: 2 });
  });

  it.each([undefined, null, '', '{not json'])('rejects body %j with VALIDATION_FAILED', (body) => {
    try {
      parseJsonBody(body);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ProblemError);
      expect((error as ProblemError).code).toBe('VALIDATION_FAILED');
    }
  });
});

describe('toResponse', () => {
  const big = { items: Array.from({ length: 200 }, (_, i) => ({ id: i, title: 'exercise title' })) };

  it('serialises JSON and always sets x-correlation-id', async () => {
    const res = toResponse({ status: 200, body: { ok: true } }, 'cid-12345678', {});
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('x-correlation-id')).toBe('cid-12345678');
    expect(await res.text()).toBe('{"ok":true}');
  });

  it('has no body or content-type for 204', async () => {
    const res = toResponse({ status: 204 }, 'cid-12345678', {});
    expect(res.headers.get('content-type')).toBeNull();
    expect(await res.text()).toBe('');
  });

  it('gzips bodies over 1 KB when Accept-Encoding allows', async () => {
    const res = toResponse({ status: 200, body: big }, 'c', { 'accept-encoding': 'br, gzip' });
    expect(res.headers.get('content-encoding')).toBe('gzip');
    expect(res.headers.get('vary')).toBe('Accept-Encoding');
    const raw = Buffer.from(await res.arrayBuffer());
    expect(JSON.parse(gunzipSync(raw).toString())).toEqual(big);
  });

  it('does not gzip small bodies, refused encodings or SSE', () => {
    expect(Buffer.byteLength(JSON.stringify(big)) > COMPRESSION_THRESHOLD_BYTES).toBe(true);
    expect(toResponse({ status: 200, body: { a: 1 } }, 'c', { 'accept-encoding': 'gzip' }).headers.get('content-encoding')).toBeNull();
    expect(toResponse({ status: 200, body: big }, 'c', {}).headers.get('content-encoding')).toBeNull();
    expect(toResponse({ status: 200, body: big }, 'c', { 'accept-encoding': 'gzip;q=0' }).headers.get('content-encoding')).toBeNull();
    const sse = toResponse(
      { status: 200, body: 'data: x\n\n'.repeat(500), headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
      'c',
      { 'accept-encoding': 'gzip' },
    );
    expect(sse.headers.get('content-encoding')).toBeNull();
  });

  it('sets cookies', () => {
    const res = toResponse({ status: 204, cookies: ['a=b', 'c=d'] }, 'c', {});
    expect(res.headers.getSetCookie()).toEqual(['a=b', 'c=d']);
  });
});

describe('problemResponse', () => {
  it('returns application/problem+json with the correlation id and Retry-After', async () => {
    const res = problemResponse(problems.maintenance({ module: 'exams', retryAfterSec: 120 }), 'cid-12345678');
    expect(res.status).toBe(503);
    expect(res.headers.get('content-type')).toBe('application/problem+json');
    expect(res.headers.get('retry-after')).toBe('120');
    expect(res.headers.get('x-correlation-id')).toBe('cid-12345678');
    const body = (await res.json()) as { code: string; correlationId: string };
    expect(body.code).toBe('MAINTENANCE');
    expect(body.correlationId).toBe('cid-12345678');
  });
});

describe('readBody', () => {
  const post = (body: string | ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
    new Request('https://qmath.test/x', { method: 'POST', body, headers, duplex: 'half' } as RequestInit);

  it('returns the text within the limit', async () => {
    expect(await readBody(post('{"a":1}'), 16)).toBe('{"a":1}');
  });

  it('refuses a declared content-length over the limit without reading', async () => {
    await expect(readBody(post('x', { 'content-length': '20000' }), 16)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('stops a streamed body as soon as it passes the limit', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 10; i++) controller.enqueue(new Uint8Array(10));
        controller.close();
      },
    });
    await expect(readBody(post(stream), 25)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('reads an empty body as an empty string', async () => {
    expect(await readBody(new Request('https://qmath.test/x'))).toBe('');
  });
});
