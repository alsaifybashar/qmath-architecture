import { gzipSync } from 'node:zlib';
import { ULID_PATTERN, ulid } from './ulid.js';
import { problems } from './problem.js';
import type { ProblemError } from './problem.js';

/** The subset of API Gateway HTTP API (v2) and REST (v1) proxy events the toolkit reads. */
export interface HttpEvent {
  headers?: Record<string, string | undefined> | null;
  queryStringParameters?: Record<string, string | undefined> | null;
  body?: string | null | undefined;
  isBase64Encoded?: boolean | undefined;
  rawPath?: string | undefined;
  path?: string | undefined;
  httpMethod?: string | undefined;
  requestContext?: {
    http?: { method?: string; path?: string };
    authorizer?: unknown;
  };
}

export interface HttpResult {
  statusCode: number;
  /** JSON-serialised unless it is a string already. Omit for 204. */
  body?: unknown;
  headers?: Record<string, string>;
  cookies?: string[];
}

export interface ApiResponse {
  statusCode: number;
  headers: Record<string, string>;
  body?: string;
  isBase64Encoded?: boolean;
  cookies?: string[];
}

export const CORRELATION_HEADER = 'x-correlation-id';
export const COMPRESSION_THRESHOLD_BYTES = 1024;
const CORRELATION_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;
const DEFAULT_PROBLEM_BASE_URL = 'https://qmath.invalid/problems';

export function problemBaseUrl(): string {
  return process.env['QMATH_PROBLEM_BASE_URL'] ?? DEFAULT_PROBLEM_BASE_URL;
}

export function lowerCaseHeaders(headers: HttpEvent['headers']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (value !== undefined) out[name.toLowerCase()] = value;
  }
  return out;
}

export function requestMethod(event: HttpEvent): string {
  return (event.requestContext?.http?.method ?? event.httpMethod ?? 'GET').toUpperCase();
}

export function requestPath(event: HttpEvent): string {
  return event.rawPath ?? event.requestContext?.http?.path ?? event.path ?? '/';
}

/** Accepts a client-supplied correlation id when it is a harmless token, otherwise generates a ULID. */
export function resolveCorrelationId(headers: Record<string, string>): string {
  const supplied = headers[CORRELATION_HEADER];
  if (supplied !== undefined && (CORRELATION_PATTERN.test(supplied) || ULID_PATTERN.test(supplied))) return supplied;
  return ulid();
}

export function rawBody(event: HttpEvent): string | undefined {
  if (event.body === undefined || event.body === null) return undefined;
  return event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
}

/** Parses the JSON request body; a missing or malformed body is VALIDATION_FAILED. Schema checks belong to the caller. */
export function parseJsonBody(event: HttpEvent): unknown {
  const raw = rawBody(event);
  if (raw === undefined || raw === '') {
    throw problems.validationFailed([{ path: '', message: 'Request body is required' }]);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw problems.validationFailed([{ path: '', message: 'Request body is not valid JSON' }]);
  }
}

function acceptsGzip(acceptEncoding: string | undefined): boolean {
  if (!acceptEncoding) return false;
  return acceptEncoding.split(',').some((part) => {
    const [coding, ...params] = part.trim().split(';');
    if (coding?.trim().toLowerCase() !== 'gzip') return false;
    return !params.some((p) => /^\s*q\s*=\s*0(\.0*)?\s*$/i.test(p));
  });
}

/** Builds the proxy response: JSON body, correlation id, and gzip above 1 KB when allowed (api.md §2.8, ADR-0034). */
export function toApiResponse(result: HttpResult, correlationId: string, requestHeaders: Record<string, string>): ApiResponse {
  const headers: Record<string, string> = { ...lowerCaseHeaders(result.headers) };
  headers[CORRELATION_HEADER] = correlationId;
  const response: ApiResponse = { statusCode: result.statusCode, headers };
  if (result.cookies && result.cookies.length > 0) response.cookies = result.cookies;
  if (result.body === undefined) return response;

  const text = typeof result.body === 'string' ? result.body : JSON.stringify(result.body);
  headers['content-type'] ??= 'application/json; charset=utf-8';
  const streaming = headers['content-type'].toLowerCase().startsWith('text/event-stream');
  const size = Buffer.byteLength(text, 'utf8');
  if (!streaming && size > COMPRESSION_THRESHOLD_BYTES && acceptsGzip(requestHeaders['accept-encoding']) && !headers['content-encoding']) {
    response.body = gzipSync(text).toString('base64');
    response.isBase64Encoded = true;
    headers['content-encoding'] = 'gzip';
    headers['vary'] = 'Accept-Encoding';
  } else {
    response.body = text;
  }
  return response;
}

export function problemResult(error: ProblemError, correlationId: string): HttpResult {
  const headers: Record<string, string> = { 'content-type': 'application/problem+json' };
  if (error.retryAfterSec !== undefined) headers['retry-after'] = String(error.retryAfterSec);
  return { statusCode: error.status, headers, body: error.toProblem(correlationId, problemBaseUrl()) };
}
