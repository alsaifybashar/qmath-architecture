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
const TAGS = ['app', 'module', 'method', 'alert', 'pseudo_uid'];
const SPAN_FIELDS = ['span_id', 'parent_span_id', 'trace_id', 'start_timestamp', 'timestamp', 'op', 'origin'];
const SPAN_DATA = ['http.request.method', 'http.method', 'http.response.status_code', 'http.status_code', 'http.route', 'next.route', 'next.span_type', 'sentry.op', 'sentry.origin', 'sentry.kind', 'sentry.sample_rate', 'sentry.segment.name.source', 'db.system', 'db.system.name'];
const TRACE_HEADER = ['trace_id', 'public_key', 'org_id', 'sample_rate', 'sample_rand', 'sampled'];
const MECHANISM = ['type', 'handled', 'synthetic', 'source', 'exception_id', 'parent_id', 'is_exception_group'];
const FRAME = ['filename', 'abs_path', 'module', 'function', 'lineno', 'colno', 'in_app', 'platform', 'pre_context', 'context_line', 'post_context'];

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
  attachStacktrace: false;
  integrations: <T extends { name: string }>(defaults: T[]) => T[];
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

/** A trace ID or public key, a number, or `sampled`. */
const TRACE_VALUE = /^(?:[0-9a-f]{32}|\d+(?:\.\d+)?|true|false)$/;
const CORRELATION_ID = /^[\w.-]{8,64}$/;
/** A fixed word, a version, or a route parameter such as `[courseId]` or `(app)`. Any other segment can be an ID or a secret. */
const FIXED_SEGMENT = /^(?:[a-z][a-z-]{0,39}|v\d|\[{1,2}[\w.-]+\]{1,2}|\([\w-]+\)|_error|_not-found)?$/;
/** Up to the next space: a URL can hold quotes and brackets, so stopping at one would let the rest through. */
const URL_OR_PATH = /(?:\b[a-z][a-z0-9+.-]{0,20}:\/\/|(?<!\w)\/)\S*/gi;
const URL_START = /[a-z][a-z0-9+.-]{0,20}:\/\/|\//i;
const ULID_OR_UUID = /(?<![0-9a-z])(?:[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?![0-9a-z])/gi;
/** `cus_NffrFeUfNV2Hib`, but not `exercise_attempts`. */
const PREFIXED_ID = /(?<![A-Za-z])[a-z]{2,8}_(?:(?:test|live)_)?(?=[a-z]*[A-Z0-9])[A-Za-z0-9]{10,}/g;
/** IPv6 needs `::` or all eight groups, so a time such as `12:30:45:123` stays. */
const IP = /(?<![0-9a-z:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?::\d{1,5})?|(?=:*[0-9a-f])[0-9a-f:]{0,40}::[0-9a-f:]{0,40}(?:(?:\.\d{1,3}){3}(?::\d{1,5})?)?)(?!:?[0-9a-z])|(?<!\d)\d{1,3}(?:\.\d{1,3}){3}(?!\d)/gi;

/** `https://user:pass@host/v1/customers/cus_1?email=x` becomes `https://host/v1/customers/[id]`. */
function safeUrl(url: string): string {
  const [, scheme = '', rest = ''] = /^([a-z][a-z0-9+.-]*:\/\/)?(.*)$/is.exec(stripQuery(url)) ?? [];
  const segments = rest.split('/');
  const host = scheme === '' ? '' : (segments.shift() ?? '').replace(/^.*@/s, '');
  const path = segments.map((segment) => (FIXED_SEGMENT.test(segment) ? segment : '[id]')).join('/');
  return `${scheme}${/^[\w.-]*(?::\d+)?$/.test(host) ? host : '[host]'}${scheme !== '' && segments.length > 0 ? '/' : ''}${path}`;
}

const mask = (value: string): string => scrubString(value).replace(ULID_OR_UUID, '[id]').replace(PREFIXED_ID, '[id]').replace(IP, '[ip]');

/** Free text: URLs and paths lose their query and IDs; e-mail and IP addresses, tokens and IDs are masked. */
const safeText = (value: string): string => mask(value.replace(URL_OR_PATH, safeUrl));

/** A URL, a route, or a name that ends in one, such as `GET /en/x`: everything from the first slash on is the URL. */
function safeName(value: string): string {
  const start = value.search(URL_START);
  if (start === -1) return mask(value);
  // Next.js also quotes the route: `resolve page server component "/[locale]"`.
  const quote = value[start - 1] === '"' && value.endsWith('"') ? '"' : '';
  return mask(value.slice(0, start) + safeUrl(value.slice(start, value.length - quote.length)) + quote);
}

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null;

function pick(source: unknown, keys: readonly string[]): Fields {
  const from = isObject(source) ? source : {};
  return Object.fromEntries(keys.filter((key) => from[key] !== undefined).map((key) => [key, from[key]]));
}

const cleanFields = (source: unknown, keys: readonly string[], clean: (value: string) => string): Fields =>
  Object.fromEntries(Object.entries(pick(source, keys)).map(([key, value]) => [key, typeof value === 'string' ? clean(value) : value]));

function safeSpan(span: unknown): Fields {
  const { description, status, op, data } = isObject(span) ? span : {};
  return {
    ...pick(span, SPAN_FIELDS),
    // A database span is named after its statement, which can hold values.
    ...(typeof description === 'string' ? { description: String(op).startsWith('db') ? (/^\w+/.exec(description)?.[0] ?? 'db') : safeName(description) } : {}),
    // The SDK takes any text as the status, such as an error message.
    ...(typeof status === 'string' ? { status: /^[a-z_]+$/.test(status) ? status : 'internal_error' } : {}),
    data: cleanFields(data, SPAN_DATA, safeName),
  };
}

/**
 * Builds the event that leaves the process from the few fields we need, so no user, address, header, cookie, body, query
 * or path parameter is in it, whatever the SDK collected (README §13). Errors and traces both go through here.
 */
export function scrubSentryEvent<T extends SentryEventLike>(event: T): T {
  const { contexts, sdkProcessingMetadata: metadata } = event;
  // Both can be what the client sent, before the middleware checked it.
  const correlationId = [event.tags?.['correlationId'], event.request?.headers?.[CORRELATION_HEADER]].find((id) => typeof id === 'string' && CORRELATION_ID.test(id));
  const module = moduleFromApiPath(/\/\S*/.exec(event.transaction ?? '')?.[0] ?? '');
  const tags = {
    ...(module === undefined ? {} : { module }),
    ...(correlationId === undefined ? {} : { correlationId }),
    ...pick(event.tags, TAGS),
  };
  const message = event.message ?? event.logentry?.message;
  const out: Fields = {
    ...pick(event, EVENT_FIELDS),
    tags,
    contexts: {
      ...(contexts?.['trace'] === undefined ? {} : { trace: safeSpan(contexts['trace']) }),
      ...(contexts?.['runtime'] === undefined ? {} : { runtime: pick(contexts['runtime'], ['name', 'version']) }),
      ...(contexts?.['nextjs'] === undefined ? {} : { nextjs: cleanFields(contexts['nextjs'], ['router_kind', 'router_path', 'route_type'], safeName) }),
    },
  };
  if (message !== undefined) out['message'] = safeText(message);
  if (event.transaction !== undefined) out['transaction'] = safeName(event.transaction);
  if (event.request) {
    const { nextjs, trace } = contexts ?? {};
    const routes = [pick(nextjs, ['router_path'])['router_path'], pick(pick(trace, ['data'])['data'], ['http.route'])['http.route']];
    // The route of Next.js has no value from the visitor in it. `/_error` hides the page that failed, and the middleware has a name there.
    const route = routes.find((path) => typeof path === 'string' && path.startsWith('/') && path !== '/_error');
    const url = event.request.url === undefined ? undefined : (route ?? event.request.url);
    out['request'] = cleanFields({ ...event.request, url }, ['method', 'url'], safeName);
  }
  if (event.fingerprint) out['fingerprint'] = event.fingerprint.map(safeText);
  if (event.spans) out['spans'] = event.spans.map(safeSpan);
  if (event.exception?.values) {
    out['exception'] = {
      values: event.exception.values.map((v) => ({
        ...cleanFields(v, ['type', 'value'], safeText),
        ...(v.mechanism === undefined ? {} : { mechanism: pick(v.mechanism, MECHANISM) }),
        ...(v.stacktrace?.frames === undefined ? {} : { stacktrace: { frames: v.stacktrace.frames.map((frame) => pick(frame, FRAME)) } }),
      })),
    };
  }
  // Console lines stay in the logs, where the correlation id finds them.
  const breadcrumbs = event.breadcrumbs?.filter((b) => b.category !== 'console');
  if (breadcrumbs) {
    out['breadcrumbs'] = breadcrumbs.map((b) => ({
      ...pick(b, ['type', 'category', 'level', 'timestamp']),
      ...cleanFields(b, ['message'], safeText),
      data: cleanFields(b.data, ['method', 'http.request.method', 'url', 'status_code'], safeName),
    }));
  }
  if (metadata) {
    // The SDK writes this one into the header of the envelope, after `beforeSend`. It holds the name of the trace, or
    // whatever the client put in its `baggage` header, so release and environment come from the event: our own options.
    const header = (metadata as Fields)['dynamicSamplingContext'];
    const checked = Object.entries(pick(header, TRACE_HEADER)).filter(([, value]) => TRACE_VALUE.test(String(value)));
    out['sdkProcessingMetadata'] = {
      ...metadata,
      ...(header === undefined ? {} : { dynamicSamplingContext: { ...Object.fromEntries(checked), ...pick(event, ['release', 'environment']) } }),
    };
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
      // All alerts come from one line of code: with a stack trace, Sentry would group those of every module into one issue.
      attachStacktrace: false,
      // Its session has a field for the user and never reaches `beforeSend`.
      integrations: (defaults) => defaults.filter(({ name }) => name !== 'ProcessSession'),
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
