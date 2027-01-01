import { createLogger } from './logger.js';
import type { Logger } from './logger.js';
import { setErrorReporter } from './report.js';
import { buildSentryOptions, requestTags } from './sentry.js';
import type { RequestInfoLike, SentryApp, SentryOptionsLike } from './sentry.js';

/** The slice of `@sentry/nextjs` used here. The apps pass the real module; tests pass a fake. */
export interface SentryLike {
  init: (options: SentryOptionsLike) => unknown;
  withScope: (callback: (scope: { setTags: (tags: Record<string, string>) => unknown }) => void) => unknown;
  captureException: (error: unknown) => unknown;
  captureMessage: (message: string, level: 'error') => unknown;
  captureRequestError: (error: unknown, request: RequestInfoLike, context: { routerKind: string; routePath: string; routeType: string }) => unknown;
}

export interface InstrumentationOptions {
  app: SentryApp;
  sentry: SentryLike;
  env?: Record<string, string | undefined> | undefined;
  logger?: Logger | undefined;
}

export interface Instrumentation {
  register: () => void;
  onRequestError: (error: unknown, request: RequestInfoLike, context: { routerKind: string; routePath: string; routeType: string }) => void;
}

/** A page that says "unavailable" is expected while a service is down. By name: Next.js bundles the class more than once. */
const isOutage = (error: unknown): boolean =>
  error instanceof Error && error.name === 'ProblemError' && 'status' in error && error.status === 503 && 'code' in error && error.code === 'DEPENDENCY_UNAVAILABLE';

/**
 * Wiring for an app's `instrumentation.ts`: Sentry (EU only) with the module and correlation id as tags, and the
 * process-wide error reporter that `reportError` uses for errors a route handler turned into a 500.
 */
export function createInstrumentation(options: InstrumentationOptions): Instrumentation {
  const env = options.env ?? process.env;
  const logger = options.logger ?? createLogger({ service: options.app });
  const { sentry } = options;
  let enabled = false;

  return {
    register: () => {
      const result = buildSentryOptions({ app: options.app, env });
      if (!result.ok) {
        const level = result.reason === 'no_dsn' ? 'info' : 'error';
        logger[level]('sentry disabled', { reason: result.reason });
        return;
      }
      sentry.init(result.options);
      enabled = true;
      setErrorReporter((error, context) => {
        sentry.withScope((scope) => {
          const tags: Record<string, string> = {};
          if (context.module) tags['module'] = context.module;
          if (context.correlationId) tags['correlationId'] = context.correlationId;
          if (context.alert) tags['alert'] = context.alert;
          scope.setTags(tags);
          if (context.alert) sentry.captureMessage(String(error), 'error');
          else sentry.captureException(error);
        });
      });
    },
    onRequestError: (error, request, context) => {
      if (!enabled || isOutage(error)) return;
      sentry.withScope((scope) => {
        scope.setTags(requestTags(request));
        sentry.captureRequestError(error, request, context);
      });
    },
  };
}
