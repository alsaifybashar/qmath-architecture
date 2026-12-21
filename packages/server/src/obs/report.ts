export interface ErrorContext {
  correlationId?: string | undefined;
  module?: string | undefined;
  /** An alert ID from docs/operations/alerts.md §2: the event is a message with tag `alert=<id>` (one Sentry rule). */
  alert?: string | undefined;
}

export type ErrorReporter = (error: unknown, context: ErrorContext) => void;

// Next.js bundles instrumentation.ts and the route handlers separately, so the reporter lives on globalThis.
const KEY = Symbol.for('qmath.obs.errorReporter');
type Holder = { [KEY]?: ErrorReporter | undefined };

/** Registers the process-wide reporter (the apps' `instrumentation.ts` passes the Sentry one). */
export function setErrorReporter(reporter: ErrorReporter | undefined): void {
  (globalThis as Holder)[KEY] = reporter;
}

/** Sends a handled error (one a route turned into a 500) to the reporter. Never throws. */
export function reportError(error: unknown, context: ErrorContext = {}): void {
  try {
    (globalThis as Holder)[KEY]?.(error, context);
  } catch {
    // reporting must never fail a request
  }
}

/** Sends an alert of the `metric` or `job` source (alerts.md §1) as a Sentry message. A no-op without Sentry. */
export function reportAlert(alert: string, message: string, context: Omit<ErrorContext, 'alert'> = {}): void {
  reportError(message, { ...context, alert });
}
