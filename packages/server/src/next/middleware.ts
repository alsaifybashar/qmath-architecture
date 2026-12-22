import { CORRELATION_HEADER, lowerCaseHeaders, problemResponse, resolveCorrelationId } from '../http.js';
import { MaintenanceChecker, checkMaintenance } from '../maintenance.js';
import type { MaintenanceSource } from '../maintenance.js';
import { problems } from '../problem.js';
import { errorFields, logJson } from './log.js';
import { moduleFromApiPath } from './modules.js';
import type { ModuleName } from './modules.js';
import { cspHeaderName, generateNonce, securityHeaders } from './security.js';
import type { Plane } from './security.js';

export const NONCE_HEADER = 'x-nonce';

export interface PlaneMiddlewareOptions {
  plane: Plane;
  /**
   * Passes the request on to the app. Apps supply `(headers) => NextResponse.next({ request: { headers } })`, so this
   * package does not depend on `next` and cannot end up with a second copy of it.
   */
  forward: (requestHeaders: Headers) => Response;
  /** Student plane only: where the maintenance flag of a module is read from (30 s cache per module). */
  maintenanceSource?: MaintenanceSource | undefined;
  /** Answers a request itself (a redirect, for example) instead of forwarding it, without the session refresh. */
  intercept?: ((request: Request, correlationId: string) => Response | undefined) | undefined;
  /** Extra headers for the forwarded request, for example the resolved locale. */
  requestHeaders?: ((request: Request) => Record<string, string>) | undefined;
  /** Refreshes the Supabase session before the app renders: `refreshSession` from `@qmath/authz`. */
  session?: ((request: Request) => Promise<{ cookie: string; setCookie: string[] } | undefined>) | undefined;
  supabaseUrl?: string | undefined;
  /** Set only on a plane whose pages upload to Storage. */
  storageUrl?: string | undefined;
  reportOnly?: boolean | undefined;
  development?: boolean | undefined;
}

/**
 * Request middleware shared by both planes: `x-correlation-id`, the maintenance 503 (student plane), the Supabase
 * session refresh, problem+json for failures, and the security headers (CSP with a per-request nonce, COOP). It never throws.
 */
const ICAL_PATH = /^\/api\/planner\/v1\/ical\//;

export function createPlaneMiddleware(options: PlaneMiddlewareOptions): (request: Request) => Promise<Response> {
  const checkers = new Map<ModuleName, MaintenanceChecker>();

  const checkerFor = (module: ModuleName): MaintenanceChecker | undefined => {
    const source = options.maintenanceSource;
    if (!source) return undefined;
    let checker = checkers.get(module);
    if (!checker) {
      checker = new MaintenanceChecker({
        module,
        load: source,
        onError: (error) => logJson({ level: 'warn', msg: 'maintenance lookup failed', module, ...errorFields(error) }),
      });
      checkers.set(module, checker);
    }
    return checker;
  };

  const headersFor = (nonce: string): Record<string, string> =>
    securityHeaders({
      plane: options.plane,
      nonce,
      supabaseUrl: options.supabaseUrl,
      storageUrl: options.storageUrl,
      reportOnly: options.reportOnly,
      development: options.development,
    });

  const decorate = (response: Response, correlationId: string, security: Record<string, string>): Response => {
    for (const [name, value] of Object.entries(security)) response.headers.set(name, value);
    response.headers.set(CORRELATION_HEADER, correlationId);
    return response;
  };

  const forwardHeaders = (request: Request, correlationId: string, nonce: string, security: Record<string, string>, cookie: string | undefined) => {
    const forwarded = new Headers(request.headers);
    if (cookie !== undefined) forwarded.set('cookie', cookie);
    for (const [name, value] of Object.entries(options.requestHeaders?.(request) ?? {})) forwarded.set(name, value);
    forwarded.set(CORRELATION_HEADER, correlationId);
    forwarded.set(NONCE_HEADER, nonce);
    forwarded.set(cspHeaderName(options.reportOnly), security[cspHeaderName(options.reportOnly)] ?? '');
    return forwarded;
  };

  return async (request) => {
    const requestHeaders = lowerCaseHeaders(request.headers);
    const correlationId = resolveCorrelationId(requestHeaders);
    const nonce = generateNonce();
    const security = headersFor(nonce);
    try {
      const { pathname } = new URL(request.url);
      const module = options.plane === 'web' ? moduleFromApiPath(pathname) : undefined;
      const checker = module ? checkerFor(module) : undefined;
      if (module && checker) {
        const maintenance = await checkMaintenance(checker, module, request.method, pathname);
        if (maintenance) return decorate(problemResponse(maintenance, correlationId, requestHeaders), correlationId, security);
      }

      // The iCal feed URL is a bearer secret on a shared-cacheable response (api.md §4.7): no referrer, no session cookie.
      if (ICAL_PATH.test(pathname)) {
        security['referrer-policy'] = 'no-referrer';
        return decorate(options.forward(forwardHeaders(request, correlationId, nonce, security, undefined)), correlationId, security);
      }

      const intercepted = options.intercept?.(request, correlationId);
      if (intercepted) return decorate(intercepted, correlationId, security);

      // A failed refresh leaves the old cookies; the handler's own token check then decides.
      const session = await options.session?.(request).catch((error: unknown) => {
        logJson({ level: 'warn', msg: 'session refresh failed', correlationId, plane: options.plane, ...errorFields(error) });
        return undefined;
      });
      const response = options.forward(forwardHeaders(request, correlationId, nonce, security, session?.cookie));
      for (const value of session?.setCookie ?? []) response.headers.append('set-cookie', value);
      return decorate(response, correlationId, security);
    } catch (error) {
      logJson({ level: 'error', msg: 'middleware failed', correlationId, plane: options.plane, ...errorFields(error) });
      return decorate(problemResponse(problems.internal(), correlationId, requestHeaders), correlationId, security);
    }
  };
}
