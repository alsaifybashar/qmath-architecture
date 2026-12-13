import { CORRELATION_HEADER } from '../correlation-header.js';
import { moduleFromApiPath } from '../next/modules.js';
import { redact, scrubString } from './redact.js';

/** EU data region only: Sentry's EU ingest hosts end in `.ingest.de.sentry.io` (README §13, platform-setup.md §4). */
const EU_DSN_HOST = /\.ingest\.de\.sentry\.io$/;
const DEFAULT_TRACES_SAMPLE_RATE = 0.1;

/** The parts of a Sentry event this package touches. Structural, so `@qmath/server` needs no Sentry dependency. */
export interface SentryEventLike {
  message?: string;
  user?: unknown;
  server_name?: string;
  request?: {
    url?: string;
    cookies?: unknown;
    headers?: Record<string, string>;
    data?: unknown;
    query_string?: unknown;
  };
  exception?: { values?: { value?: string }[] };
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  breadcrumbs?: { message?: string; data?: unknown }[];
  tags?: Record<string, unknown>;
  spans?: { description?: string; data?: unknown }[];
  transaction?: string;
}

export interface SentryOptionsLike {
  dsn: string;
  environment: string;
  release?: string | undefined;
  sendDefaultPii: false;
  tracesSampleRate: number;
  initialScope: { tags: Record<string, string> };
  beforeSend: <T extends SentryEventLike>(event: T) => T | null;
  beforeSendTransaction: <T extends SentryEventLike>(event: T) => T | null;
}

export type SentryApp = 'web' | 'admin';

export interface SentryOptionsInput {
  app: SentryApp;
  env: Record<string, string | undefined>;
}

export type SentryOptionsResult = { ok: true; options: SentryOptionsLike } | { ok: false; reason: 'no_dsn' | 'non_eu_dsn' };

function parseSampleRate(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_TRACES_SAMPLE_RATE;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : DEFAULT_TRACES_SAMPLE_RATE;
}

export function isEuSentryDsn(dsn: string): boolean {
  try {
    const url = new URL(dsn);
    return url.protocol === 'https:' && EU_DSN_HOST.test(url.hostname);
  } catch {
    return false;
  }
}

function stripQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

/**
 * Removes personal data from an event before it leaves the process: no user, cookies, body, query string or headers
 * other than the correlation id, and e-mail addresses and tokens masked inside messages (README §13).
 */
export function scrubSentryEvent<T extends SentryEventLike>(event: T): T {
  const out: SentryEventLike = { ...event };
  delete out.user;
  delete out.server_name;
  if (typeof out.message === 'string') out.message = scrubString(out.message);
  if (out.exception?.values) {
    out.exception = {
      ...out.exception,
      values: out.exception.values.map((v) => (typeof v.value === 'string' ? { ...v, value: scrubString(v.value) } : v)),
    };
  }
  if (out.request) {
    const correlation = out.request.headers?.[CORRELATION_HEADER];
    out.request = {
      ...(out.request.url === undefined ? {} : { url: scrubString(stripQuery(out.request.url)) }),
      ...(correlation === undefined ? {} : { headers: { [CORRELATION_HEADER]: correlation } }),
    };
  }
  if (typeof out.transaction === 'string') out.transaction = scrubString(stripQuery(out.transaction));
  if (out.spans) {
    out.spans = out.spans.map((span) => ({
      ...span,
      ...(typeof span.description === 'string' ? { description: scrubString(stripQuery(span.description)) } : {}),
      ...(span.data === undefined ? {} : { data: redact(span.data) }),
    }));
  }
  if (out.extra) out.extra = redact(out.extra) as Record<string, unknown>;
  if (out.contexts) out.contexts = redact(out.contexts) as Record<string, unknown>;
  if (out.breadcrumbs) {
    out.breadcrumbs = out.breadcrumbs.map((b) => ({
      ...b,
      ...(typeof b.message === 'string' ? { message: scrubString(b.message) } : {}),
      ...(b.data === undefined ? {} : { data: redact(b.data) }),
    }));
  }
  return out as T;
}

/**
 * Options for `Sentry.init` in an app's `instrumentation.ts`. Returns no options when the DSN is missing (local runs,
 * previews without Sentry) or when it points outside the EU region, so personal-data-adjacent events cannot leave it.
 */
export function buildSentryOptions({ app, env }: SentryOptionsInput): SentryOptionsResult {
  const dsn = env['SENTRY_DSN']?.trim();
  if (!dsn) return { ok: false, reason: 'no_dsn' };
  if (!isEuSentryDsn(dsn)) return { ok: false, reason: 'non_eu_dsn' };
  const release = env['VERCEL_GIT_COMMIT_SHA'];
  return {
    ok: true,
    options: {
      dsn,
      environment: env['VERCEL_ENV'] ?? env['NODE_ENV'] ?? 'development',
      release,
      sendDefaultPii: false,
      tracesSampleRate: parseSampleRate(env['SENTRY_TRACES_SAMPLE_RATE']),
      initialScope: { tags: { app } },
      beforeSend: (event) => scrubSentryEvent(event),
      beforeSendTransaction: (event) => scrubSentryEvent(event),
    },
  };
}

export interface RequestInfoLike {
  path: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
}

/** Sentry tags for an errored request: the module (from the API path) and the correlation id. */
export function requestTags(request: RequestInfoLike): Record<string, string> {
  const tags: Record<string, string> = { method: request.method };
  const module = moduleFromApiPath(stripQuery(request.path));
  if (module) tags['module'] = module;
  const header = request.headers[CORRELATION_HEADER];
  const correlationId = Array.isArray(header) ? header[0] : header;
  if (correlationId) tags['correlationId'] = correlationId;
  return tags;
}
