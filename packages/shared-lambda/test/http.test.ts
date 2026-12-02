import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  COMPRESSION_THRESHOLD_BYTES,
  lowerCaseHeaders,
  parseJsonBody,
  requestMethod,
  requestPath,
  resolveCorrelationId,
  toApiResponse,
} from '../src/http.js';
import { ProblemError } from '../src/problem.js';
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

  it.each(['short', 'has spaces in it', 'x'.repeat(65), 'line\nbreak-injection', '<script>alert(1)</script>'])(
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
  it('lower-cases header names and drops undefined values', () => {
    expect(lowerCaseHeaders({ 'Accept-Language': 'sv', X: undefined })).toEqual({ 'accept-language': 'sv' });
    expect(lowerCaseHeaders(null)).toEqual({});
  });

  it('reads method and path from HTTP API v2 and REST v1 events', () => {
    expect(requestMethod({ requestContext: { http: { method: 'post' } } })).toBe('POST');
    expect(requestMethod({ httpMethod: 'GET' })).toBe('GET');
    expect(requestPath({ rawPath: '/a' })).toBe('/a');
    expect(requestPath({ path: '/b' })).toBe('/b');
  });

  it('parses JSON bodies, including base64', () => {
    expect(parseJsonBody({ body: '{"a":1}' })).toEqual({ a: 1 });
    expect(parseJsonBody({ body: Buffer.from('{"a":2}').toString('base64'), isBase64Encoded: true })).toEqual({ a: 2 });
  });

  it.each([undefined, null, '', '{not json'])('rejects body %j with VALIDATION_FAILED', (body) => {
    try {
      parseJsonBody({ body });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ProblemError);
      expect((error as ProblemError).code).toBe('VALIDATION_FAILED');
    }
  });
});

describe('toApiResponse', () => {
  const big = { items: Array.from({ length: 200 }, (_, i) => ({ id: i, title: 'exercise title' })) };

  it('serialises JSON and always sets x-correlation-id', () => {
    const res = toApiResponse({ statusCode: 200, body: { ok: true } }, 'cid-12345678', {});
    expect(res).toEqual({
      statusCode: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'x-correlation-id': 'cid-12345678' },
      body: '{"ok":true}',
    });
  });

  it('has no body or content-type for 204', () => {
    const res = toApiResponse({ statusCode: 204 }, 'cid-12345678', {});
    expect(res.body).toBeUndefined();
    expect(res.headers['content-type']).toBeUndefined();
  });

  it('gzips bodies over 1 KB when Accept-Encoding allows', () => {
    const res = toApiResponse({ statusCode: 200, body: big }, 'c', { 'accept-encoding': 'br, gzip' });
    expect(res.isBase64Encoded).toBe(true);
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(res.headers['vary']).toBe('Accept-Encoding');
    expect(JSON.parse(gunzipSync(Buffer.from(res.body ?? '', 'base64')).toString())).toEqual(big);
  });

  it('does not gzip small bodies, refused encodings or SSE', () => {
    const small = Buffer.byteLength(JSON.stringify(big)) > COMPRESSION_THRESHOLD_BYTES;
    expect(small).toBe(true);
    expect(toApiResponse({ statusCode: 200, body: { a: 1 } }, 'c', { 'accept-encoding': 'gzip' }).isBase64Encoded).toBeUndefined();
    expect(toApiResponse({ statusCode: 200, body: big }, 'c', {}).isBase64Encoded).toBeUndefined();
    expect(toApiResponse({ statusCode: 200, body: big }, 'c', { 'accept-encoding': 'gzip;q=0' }).isBase64Encoded).toBeUndefined();
    const sse = toApiResponse(
      { statusCode: 200, body: 'data: x\n\n'.repeat(500), headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
      'c',
      { 'accept-encoding': 'gzip' },
    );
    expect(sse.isBase64Encoded).toBeUndefined();
    expect(sse.headers['content-encoding']).toBeUndefined();
  });

  it('passes cookies through', () => {
    expect(toApiResponse({ statusCode: 204, cookies: ['a=b'] }, 'c', {}).cookies).toEqual(['a=b']);
  });
});
