import { Logger } from '@aws-lambda-powertools/logger';
import { Metrics, MetricUnit } from '@aws-lambda-powertools/metrics';
import { Tracer } from '@aws-lambda-powertools/tracer';
import type { BasePersistenceLayer } from '@aws-lambda-powertools/idempotency/persistence';
import type { Context } from 'aws-lambda';
import {
  hashBody,
  type IdempotencyRunner,
  createIdempotencyRunner,
  readIdempotencyKey,
  DEFAULT_IDEMPOTENCY_TTL_SEC,
} from './idempotency.js';
import {
  lowerCaseHeaders,
  parseJsonBody,
  problemResult,
  requestMethod,
  requestPath,
  resolveCorrelationId,
  toApiResponse,
} from './http.js';
import type { ApiResponse, HttpEvent, HttpResult } from './http.js';
import { parseAcceptLanguage } from './locale.js';
import { MaintenanceChecker, checkMaintenance } from './maintenance.js';
import { ProblemError, problems } from './problem.js';
import type { Locale } from './problem.js';

export interface IdempotentOptions {
  /** Reject with 400 when the header is missing (mandatory routes in api.md §2.5). */
  required?: boolean;
  /** Defaults to 24 h; Stripe operations use 30 d. */
  expiresAfterSeconds?: number;
}

export interface RequestContext {
  event: HttpEvent;
  lambdaContext: Context;
  logger: Logger;
  metrics: Metrics;
  correlationId: string;
  method: string;
  path: string;
  /** Request headers with lower-cased names. */
  headers: Record<string, string>;
  query: Record<string, string | undefined>;
  /** `en` or `sv` from Accept-Language, undefined when the header names neither (fall back to the profile locale). */
  locale: Locale | undefined;
  /** Parses the JSON body. Throws VALIDATION_FAILED; validate the shape against `@qmath/contracts` afterwards. */
  json(): unknown;
  /** Runs `fn` once per Idempotency-Key (api.md §2.5). Without a header it just runs `fn`, unless `required`. */
  idempotent(fn: () => Promise<HttpResult>, options?: IdempotentOptions): Promise<HttpResult>;
}

export interface HandlerOptions {
  module: string;
  /** X-Ray: only the tutor, exams, billing webhook and notifications (ADR-0022). */
  tracing?: boolean;
  metricsNamespace?: string;
  idempotency?: { tableName?: string; persistenceStore?: BasePersistenceLayer };
  /** Pass `false` for modules that must never enter maintenance, or a checker to replace the default. */
  maintenance?: MaintenanceChecker | false;
  logger?: Logger;
  metrics?: Metrics;
}

export type RouteHandler = (ctx: RequestContext) => Promise<HttpResult>;
export type LambdaHandler = (event: HttpEvent, context: Context) => Promise<ApiResponse>;

function callerScope(event: HttpEvent): string {
  const authorizer = event.requestContext?.authorizer as
    | { jwt?: { claims?: Record<string, unknown> }; claims?: Record<string, unknown> }
    | undefined;
  const uid = (authorizer?.jwt?.claims ?? authorizer?.claims)?.['qm:uid'];
  return typeof uid === 'string' && uid !== '' ? uid : 'anonymous';
}

/**
 * Wraps a route handler with the cross-cutting behaviour every module shares: Powertools logger, EMF metrics and
 * optional tracing, correlation id, the maintenance gate, RFC 9457 error mapping and response compression.
 * Create it once at module scope so clients and caches survive across invocations.
 */
export function createHandler(options: HandlerOptions, handle: RouteHandler): LambdaHandler {
  const { module } = options;
  const logger = options.logger ?? new Logger({ serviceName: module });
  const metrics =
    options.metrics ??
    new Metrics({
      namespace: options.metricsNamespace ?? process.env['POWERTOOLS_METRICS_NAMESPACE'] ?? 'Qmath',
      serviceName: module,
    });
  const tracer = new Tracer({ serviceName: module, enabled: options.tracing === true });
  const maintenance =
    options.maintenance === false
      ? undefined
      : (options.maintenance ??
        new MaintenanceChecker({
          module,
          onError: (error) => logger.warn('Maintenance flag refresh failed; using last known value', error as Error),
        }));
  const runners = new Map<number, IdempotencyRunner>();

  function runnerFor(expiresAfterSeconds: number): IdempotencyRunner {
    let runner = runners.get(expiresAfterSeconds);
    if (!runner) {
      runner = createIdempotencyRunner({ ...options.idempotency, expiresAfterSeconds });
      runners.set(expiresAfterSeconds, runner);
    }
    return runner;
  }

  return async (event, lambdaContext) => {
    const started = Date.now();
    const headers = lowerCaseHeaders(event.headers);
    const correlationId = resolveCorrelationId(headers);
    const method = requestMethod(event);
    const path = requestPath(event);

    logger.addContext(lambdaContext);
    logger.appendKeys({ correlationId });
    const parent = tracer.getSegment();
    const segment = parent?.addNewSubsegment(`## ${module}`);
    if (segment) {
      tracer.setSegment(segment);
      tracer.putAnnotation('correlationId', correlationId);
    }

    const ctx: RequestContext = {
      event,
      lambdaContext,
      logger,
      metrics,
      correlationId,
      method,
      path,
      headers,
      query: event.queryStringParameters ?? {},
      locale: parseAcceptLanguage(headers['accept-language']),
      json: () => parseJsonBody(event),
      idempotent: async (fn, idemOptions = {}) => {
        const key = readIdempotencyKey(headers, idemOptions.required ?? false);
        if (key === undefined) return fn();
        const run = runnerFor(idemOptions.expiresAfterSeconds ?? DEFAULT_IDEMPOTENCY_TTL_SEC);
        return run(
          { scope: `${callerScope(event)}#${method} ${path}`, key, bodyHash: hashBody(event), lambdaContext },
          fn,
        );
      },
    };

    let result: HttpResult;
    try {
      const blocked = maintenance ? await checkMaintenance(maintenance, module, method, path) : undefined;
      if (blocked) throw blocked;
      result = await handle(ctx);
    } catch (error) {
      if (error instanceof ProblemError) {
        if (error.status >= 500) logger.warn('Request failed with a server problem', { code: error.code });
        else logger.info('Request rejected', { code: error.code });
        result = problemResult(error, correlationId);
      } else {
        logger.error('Unhandled error', error as Error);
        if (segment) segment.addError(error as Error);
        result = problemResult(problems.internal(), correlationId);
      }
    }

    metrics.addMetric('HttpRequests', MetricUnit.Count, 1);
    if (result.statusCode >= 500) metrics.addMetric('HttpServerErrors', MetricUnit.Count, 1);
    metrics.addMetric('HttpLatency', MetricUnit.Milliseconds, Date.now() - started);
    metrics.publishStoredMetrics();

    if (segment) {
      segment.close();
      if (parent) tracer.setSegment(parent);
    }
    logger.resetKeys();
    return toApiResponse(result, correlationId, headers);
  };
}
