import { CORRELATION_HEADER } from '../correlation-header.js';
import { moduleFromApiPath } from '../next/modules.js';
import { scrubString } from './redact.js';

/** EU data region only: Sentry's EU ingest hosts end in `.ingest.de.sentry.io` (README §13, platform-setup.md §4). */
const EU_DSN_HOST = /\.ingest\.de\.sentry\.io$/;
const DEFAULT_TRACES_SAMPLE_RATE = 0.1;

/** What the SDK may gather by itself. Its defaults are all on, whatever `sendDefaultPii` says. */
const NO_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: { allow: [CORRELATION_HEADER] }, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
};

/** Everything not named in these lists is left out, so a field that a new SDK version adds does not leave the process. */
const EVENT_FIELDS = ['event_id', 'type', 'timestamp', 'start_timestamp', 'level', 'platform', 'release', 'dist', 'environment', 'sdk', 'debug_meta', 'transaction_info'];
const TAGS = ['app', 'module', 'method', 'correlationId', 'alert', 'pseudo_uid'];
const SPAN_FIELDS = ['span_id', 'parent_span_id', 'trace_id', 'start_timestamp', 'timestamp', 'op', 'origin'];
const SPAN_DATA = ['http.request.method', 'http.method', 'http.response.status_code', 'http.status_code', 'http.route', 'next.route', 'next.span_type', 'sentry.op', 'sentry.origin', 'sentry.kind', 'sentry.sample_rate', 'sentry.segment.name.source', 'db.system', 'db.system.name'];
const TRACE_HEADER = ['trace_id', 'public_key', 'org_id', 'environment', 'release', 'sample_rate', 'sample_rand', 'sampled'];
const MECHANISM = ['type', 'handled', 'source', 'exception_id', 'parent_id', 'is_exception_group'];

type Fields = Record<string, unknown>;

/** The parts of a Sentry event this package reads. Structural, so `@qmath/server` needs no Sentry dependency. */
export interface SentryEventLike {
  type?: string | undefined;
  message?: string;
  logentry?: { message?: string };
  transaction?: string;
  request?: { method?: string; url?: string; headers?: Record<string, string> };
  exception?: { values?: { type?: string; value?: string; mechanism?: object; stacktrace?: { frames?: object[] } }[] };
  contexts?: Record<string, unknown>;
  breadcrumbs?: { type?: string; category?: string; level?: string; timestamp?: number; message?: string; data?: Fields }[];
  tags?: Record<string, unknown>;
  spans?: object[];
  fingerprint?: string[];
  sdkProcessingMetadata?: object;
}

export interface SentryOptionsLike {
  dsn: string;
  environment: string;
  release?: string | undefined;
  sendDefaultPii: false;
  traceLifecycle: 'static';
  tracePropagationTargets: string[];
  dataCollection: typeof NO_COLLECTION;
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

const CORRELATION_ID = /^[\w.-]{8,64}$/;
/** A fixed word, a version, or a route parameter such as `[courseId]` or `(app)`. Any other segment can be an ID or a secret. */
const FIXED_SEGMENT = /^(?:[a-z][a-z-]{0,39}|v\d|\[{1,2}[\w.-]+\]{1,2}|\([\w-]+\))?$/;
const URL_OR_PATH = /(?:\b[a-z][a-z0-9+.-]*:\/\/|(?<!\w)\/)[^\s"'<>]*/gi;
const ULID_OR_UUID = /\b(?:[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\b/gi;
const IP = /\b\d{1,3}(?:\.\d{1,3}){3}\b|(?<![\w:])(?:[0-9a-f]{0,4}:){3,7}[0-9a-f]{0,4}(?![\w:])/gi;

/** `https://user:pass@host/v1/customers/cus_1?email=x` becomes `https://host/v1/customers/[id]`. */
function safeUrl(url: string): string {
  const [, scheme = '', rest = ''] = /^([a-z][a-z0-9+.-]*:\/\/)?(.*)$/is.exec(stripQuery(url)) ?? [];
  const segments = rest.split('/');
  const host = scheme === '' ? '' : (segments.shift() ?? '').replace(/^.*@/, '');
  const path = segments.map((segment) => (FIXED_SEGMENT.test(segment) ? segment : '[id]')).join('/');
  return `${scheme}${host}${scheme !== '' && segments.length > 0 ? '/' : ''}${path}`;
}

/** Free text and names: URLs and paths lose their query and IDs; e-mail and IP addresses, tokens and IDs are masked. */
function safeText(value: string): string {
  return scrubString(value.replace(URL_OR_PATH, safeUrl)).replace(ULID_OR_UUID, '[id]').replace(IP, '[ip]');
}

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null;

function pick(source: unknown, keys: readonly string[]): Fields {
  const from = isObject(source) ? source : {};
  return Object.fromEntries(keys.filter((key) => from[key] !== undefined).map((key) => [key, from[key]]));
}

const textFields = (source: unknown, keys: readonly string[]): Fields =>
  Object.fromEntries(Object.entries(pick(source, keys)).map(([key, value]) => [key, typeof value === 'string' ? safeText(value) : value]));

function safeSpan(span: unknown): Fields {
  const { description, status, op, data } = isObject(span) ? span : {};
  return {
    ...pick(span, SPAN_FIELDS),
    // A database span is named after its statement, which can hold values.
    ...(typeof description === 'string' ? { description: String(op).startsWith('db') ? (/^\w+/.exec(description)?.[0] ?? 'db') : safeText(description) } : {}),
    // The SDK takes any text as the status, such as an error message.
    ...(typeof status === 'string' ? { status: /^[a-z_]+$/.test(status) ? status : 'internal_error' } : {}),
    data: textFields(data, SPAN_DATA),
  };
}

/**
 * Builds the event that leaves the process from the few fields we need, so no user, address, header, cookie, body, query
 * or path parameter is in it, whatever the SDK collected (README §13). Errors and traces both go through here.
 */
export function scrubSentryEvent<T extends SentryEventLike>(event: T): T {
  const { contexts, sdkProcessingMetadata: metadata } = event;
  const correlationId = event.request?.headers?.[CORRELATION_HEADER];
  const module = moduleFromApiPath(/\/\S*/.exec(event.transaction ?? '')?.[0] ?? '');
  const tags = {
    ...(module === undefined ? {} : { module }),
    ...(correlationId !== undefined && CORRELATION_ID.test(correlationId) ? { correlationId } : {}),
    ...pick(event.tags, TAGS),
  };
  const message = event.message ?? event.logentry?.message;
  const out: Fields = {
    ...pick(event, EVENT_FIELDS),
    tags,
    contexts: {
      ...(contexts?.['trace'] === undefined ? {} : { trace: safeSpan(contexts['trace']) }),
      ...(contexts?.['runtime'] === undefined ? {} : { runtime: pick(contexts['runtime'], ['name', 'version']) }),
      ...(contexts?.['nextjs'] === undefined ? {} : { nextjs: textFields(contexts['nextjs'], ['router_kind', 'router_path', 'route_type']) }),
    },
  };
  if (message !== undefined) out['message'] = safeText(message);
  if (event.transaction !== undefined) out['transaction'] = safeText(event.transaction);
  if (event.request) out['request'] = textFields(event.request, ['method', 'url']);
  if (event.fingerprint) out['fingerprint'] = event.fingerprint.map(safeText);
  if (event.spans) out['spans'] = event.spans.map(safeSpan);
  if (event.exception?.values) {
    out['exception'] = {
      values: event.exception.values.map((v) => ({
        ...textFields(v, ['type', 'value']),
        ...(v.mechanism === undefined ? {} : { mechanism: pick(v.mechanism, MECHANISM) }),
        ...(v.stacktrace?.frames === undefined ? {} : { stacktrace: { frames: v.stacktrace.frames.map((frame) => ({ ...frame, vars: undefined })) } }),
      })),
    };
  }
  // Console lines stay in the logs, where the correlation id finds them.
  const breadcrumbs = event.breadcrumbs?.filter((b) => b.category !== 'console');
  if (breadcrumbs) {
    out['breadcrumbs'] = breadcrumbs.map((b) => ({
      ...pick(b, ['type', 'category', 'level', 'timestamp']),
      ...textFields(b, ['message']),
      data: textFields(b.data, ['method', 'http.request.method', 'url', 'status_code']),
    }));
  }
  if (metadata) {
    // The SDK writes this one into the header of the envelope, after `beforeSend`, with the name of the trace in it.
    const header = (metadata as Fields)['dynamicSamplingContext'];
    out['sdkProcessingMetadata'] = { ...metadata, ...(header === undefined ? {} : { dynamicSamplingContext: pick(header, TRACE_HEADER) }) };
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
      // Streamed traces, the default, never reach `beforeSendTransaction`.
      traceLifecycle: 'static',
      // No trace headers to Supabase, Stripe or Bedrock: they would carry the name of the trace.
      tracePropagationTargets: [],
      dataCollection: NO_COLLECTION,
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
