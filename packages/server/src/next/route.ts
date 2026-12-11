import { CORRELATION_HEADER, lowerCaseHeaders, problemResponse, resolveCorrelationId, toResponse } from '../http.js';
import type { HttpResult } from '../http.js';
import { ProblemError, problems } from '../problem.js';
import { reportError } from '../obs/report.js';
import { errorFields, logJson } from './log.js';
import { moduleFromApiPath } from './modules.js';

export interface RouteContext {
  correlationId: string;
  /** Request headers with lower-case names. */
  headers: Record<string, string>;
}

type RouteResult = Response | HttpResult;

/**
 * Wraps a Next.js route handler: every response carries `x-correlation-id`, a thrown `ProblemError` becomes
 * `application/problem+json`, and any other error becomes a 500 `INTERNAL_ERROR` without leaking its message.
 */
export function route<Args extends unknown[]>(
  handler: (request: Request, context: RouteContext, ...args: Args) => RouteResult | Promise<RouteResult>,
): (request: Request, ...args: Args) => Promise<Response> {
  return async (request, ...args) => {
    const headers = lowerCaseHeaders(request.headers);
    const correlationId = resolveCorrelationId(headers);
    try {
      const result = await handler(request, { correlationId, headers }, ...args);
      if (result instanceof Response) {
        const out = new Response(result.body, { status: result.status, statusText: result.statusText, headers: result.headers });
        out.headers.set(CORRELATION_HEADER, correlationId);
        return out;
      }
      return toResponse(result, correlationId, headers);
    } catch (error) {
      if (error instanceof ProblemError) return problemResponse(error, correlationId, headers);
      logJson({ level: 'error', msg: 'route handler failed', correlationId, method: request.method, ...errorFields(error) });
      reportError(error, { correlationId, module: moduleFromApiPath(new URL(request.url).pathname) });
      return problemResponse(problems.internal(), correlationId, headers);
    }
  };
}

/** Handler for an app's catch-all `/api/[...path]` route: unknown API paths answer problem+json, not HTML. */
export const notFoundRoute = route(() => {
  throw problems.notFound();
});
