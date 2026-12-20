import { gzipSync } from 'node:zlib';
import { ULID_PATTERN, ulid } from './ulid.js';
import { problems } from './problem.js';
import type { ProblemError } from './problem.js';

export interface HttpResult {
  status: number;
  /** JSON-serialised unless it is a string already. Omit for 204. */
  body?: unknown;
  headers?: Record<string, string>;
  /** Raw `Set-Cookie` values. */
  cookies?: string[];
}

import { CORRELATION_HEADER } from './correlation-header.js';

export { CORRELATION_HEADER };
export const COMPRESSION_THRESHOLD_BYTES = 1024;
// The first character is alphanumeric: the event contract (meta.correlationId) rejects anything else.
const CORRELATION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;
const DEFAULT_PROBLEM_BASE_URL = 'https://qmath.invalid/problems';

export function problemBaseUrl(): string {
  return process.env['QMATH_PROBLEM_BASE_URL'] ?? DEFAULT_PROBLEM_BASE_URL;
}

/** Lower-cases header names and drops undefined values. Accepts a Web `Headers` object or a plain record. */
export function lowerCaseHeaders(headers: Headers | Record<string, string | undefined> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    headers.forEach((value, name) => {
      out[name.toLowerCase()] = value;
    });
    return out;
  }
  for (const [name, value] of Object.entries(headers as Record<string, string | undefined>)) {
    if (value !== undefined) out[name.toLowerCase()] = value;
  }
  return out;
}

/** Accepts a client-supplied correlation id when it is a harmless token, otherwise generates a ULID. */
export function resolveCorrelationId(headers: Record<string, string>): string {
  const supplied = headers[CORRELATION_HEADER];
  if (supplied !== undefined && (CORRELATION_PATTERN.test(supplied) || ULID_PATTERN.test(supplied))) return supplied;
  return ulid();
}

/** Parses a JSON request body; a missing or malformed body is VALIDATION_FAILED. Schema checks belong to the caller. */
export function parseJsonBody(raw: string | null | undefined): unknown {
  if (raw === undefined || raw === null || raw === '') {
    throw problems.validationFailed([{ path: '', message: 'Request body is required' }]);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw problems.validationFailed([{ path: '', message: 'Request body is not valid JSON' }]);
  }
}

/** Body limits (api.md §2.2). */
export const BODY_LIMITS = { default: 16 * 1024, analytics: 64 * 1024, cms: 2 * 1024 * 1024 } as const;

/**
 * Reads a request body as text, refusing more than `maxBytes` before it is all in memory: a larger `content-length` is
 * rejected at once, and a streamed body is cut off as soon as it passes the limit. Over the limit is VALIDATION_FAILED.
 */
export async function readBody(request: Request, maxBytes: number = BODY_LIMITS.default): Promise<string> {
  const tooLarge = () => problems.validationFailed([{ path: '', message: `Body exceeds ${maxBytes} bytes` }]);
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes) throw tooLarge();
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Reads and parses the JSON body of a Web `Request`. */
export async function readJsonBody(request: Request): Promise<unknown> {
  return parseJsonBody(await request.text());
}

function acceptsGzip(acceptEncoding: string | undefined): boolean {
  if (!acceptEncoding) return false;
  return acceptEncoding.split(',').some((part) => {
    const [coding, ...params] = part.trim().split(';');
    if (coding?.trim().toLowerCase() !== 'gzip') return false;
    return !params.some((p) => /^\s*q\s*=\s*0(\.0*)?\s*$/i.test(p));
  });
}

/**
 * Builds a Web `Response`: JSON body, `x-correlation-id`, and gzip above 1 KB when the client allows it. Server-sent
 * events are never compressed (api.md §2.8).
 */
export function toResponse(result: HttpResult, correlationId: string, requestHeaders: Record<string, string>): Response {
  const headers = new Headers(lowerCaseHeaders(result.headers));
  headers.set(CORRELATION_HEADER, correlationId);
  for (const cookie of result.cookies ?? []) headers.append('set-cookie', cookie);
  if (result.body === undefined) return new Response(null, { status: result.status, headers });

  const text = typeof result.body === 'string' ? result.body : JSON.stringify(result.body);
  if (!headers.has('content-type')) headers.set('content-type', 'application/json; charset=utf-8');
  const streaming = (headers.get('content-type') ?? '').toLowerCase().startsWith('text/event-stream');
  const size = Buffer.byteLength(text, 'utf8');
  if (!streaming && size > COMPRESSION_THRESHOLD_BYTES && acceptsGzip(requestHeaders['accept-encoding']) && !headers.has('content-encoding')) {
    headers.set('content-encoding', 'gzip');
    headers.set('vary', 'Accept-Encoding');
    return new Response(new Uint8Array(gzipSync(text)), { status: result.status, headers });
  }
  return new Response(text, { status: result.status, headers });
}

export function problemResult(error: ProblemError, correlationId: string): HttpResult {
  const headers: Record<string, string> = { 'content-type': 'application/problem+json' };
  if (error.retryAfterSec !== undefined) headers['retry-after'] = String(error.retryAfterSec);
  return { status: error.status, headers, body: error.toProblem(correlationId, problemBaseUrl()) };
}

/** RFC 9457 `application/problem+json` response with the correlation id. */
export function problemResponse(error: ProblemError, correlationId: string, requestHeaders: Record<string, string> = {}): Response {
  return toResponse(problemResult(error, correlationId), correlationId, requestHeaders);
}
