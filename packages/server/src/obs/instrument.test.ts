import { afterEach, describe, expect, it } from 'vitest';
import { problems } from '../problem.js';
import { createInstrumentation } from './instrument.js';
import type { SentryLike } from './instrument.js';
import { createLogger } from './logger.js';
import { reportAlert, reportError, setErrorReporter } from './report.js';

const EU_DSN = 'https://abc123@o4500.ingest.de.sentry.io/4511';

function fakeSentry() {
  const calls: { fn: string; tags?: Record<string, string>; error?: unknown }[] = [];
  let tags: Record<string, string> = {};
  const sentry: SentryLike = {
    init: () => calls.push({ fn: 'init' }),
    withScope: (cb) => {
      tags = {};
      cb({ setTags: (t) => (tags = { ...tags, ...t }) });
    },
    captureException: (error) => calls.push({ fn: 'captureException', tags, error }),
    captureMessage: (message) => calls.push({ fn: 'captureMessage', tags, error: message }),
    captureRequestError: (error) => calls.push({ fn: 'captureRequestError', tags, error }),
  };
  return { sentry, calls };
}

const quiet = () => createLogger({ service: 'web', sink: () => undefined });
const context = { routerKind: 'App Router', routePath: '/api/exams/v1/exams', routeType: 'route' };
const request = { path: '/api/exams/v1/exams', method: 'POST', headers: { 'x-correlation-id': 'corr-12345678' } };

afterEach(() => setErrorReporter(undefined));

describe('createInstrumentation', () => {
  it('initialises Sentry and tags request errors with module and correlation id', () => {
    const { sentry, calls } = fakeSentry();
    const instrumentation = createInstrumentation({ app: 'web', sentry, env: { SENTRY_DSN: EU_DSN }, logger: quiet() });
    instrumentation.register();
    const boom = new Error('boom');
    instrumentation.onRequestError(boom, request, context);
    expect(calls).toEqual([
      { fn: 'init' },
      { fn: 'captureRequestError', tags: { method: 'POST', module: 'exams', correlationId: 'corr-12345678' }, error: boom },
    ]);
  });

  it('leaves out an expected outage on a page, and no other problem', () => {
    const { sentry, calls } = fakeSentry();
    const instrumentation = createInstrumentation({ app: 'web', sentry, env: { SENTRY_DSN: EU_DSN }, logger: quiet() });
    instrumentation.register();
    const sent = [problems.internal(), problems.tutorBusy(5)];
    for (const error of [problems.dependencyUnavailable(), ...sent]) instrumentation.onRequestError(error, request, context);
    expect(calls.slice(1).map(({ error }) => error)).toEqual(sent);
  });

  it('routes handled errors to Sentry through reportError with the correlation id', () => {
    const { sentry, calls } = fakeSentry();
    createInstrumentation({ app: 'admin', sentry, env: { SENTRY_DSN: EU_DSN }, logger: quiet() }).register();
    const boom = new Error('boom');
    reportError(boom, { correlationId: 'corr-12345678', module: 'admin' });
    expect(calls.at(-1)).toEqual({ fn: 'captureException', tags: { module: 'admin', correlationId: 'corr-12345678' }, error: boom });
  });

  it('sends an alert as a Sentry message tagged with the alert ID and module', () => {
    const { sentry, calls } = fakeSentry();
    createInstrumentation({ app: 'web', sentry, env: { SENTRY_DSN: EU_DSN }, logger: quiet() }).register();
    reportAlert('dead-letter-depth', 'RB-07: dead-letter queue not empty (dead-letter-depth)', { module: 'exams' });
    expect(calls.at(-1)).toEqual({
      fn: 'captureMessage',
      tags: { module: 'exams', alert: 'dead-letter-depth' },
      error: 'RB-07: dead-letter queue not empty (dead-letter-depth)',
    });
  });

  it('stays off without a DSN and logs why, and never starts with a non-EU DSN', () => {
    for (const [env, level] of [
      [{}, 'info'],
      [{ SENTRY_DSN: 'https://k@o1.ingest.us.sentry.io/1' }, 'error'],
    ] as const) {
      const { sentry, calls } = fakeSentry();
      const lines: string[] = [];
      const instrumentation = createInstrumentation({ app: 'web', sentry, env, logger: createLogger({ service: 'web', sink: (_l, line) => lines.push(line) }) });
      instrumentation.register();
      instrumentation.onRequestError(new Error('x'), request, context);
      reportError(new Error('x'), { correlationId: 'c' });
      reportAlert('dead-letter-depth', 'x', { module: 'exams' });
      expect(calls).toEqual([]);
      expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({ msg: 'sentry disabled', level });
    }
  });

  it('reportError never throws, even when Sentry does', () => {
    setErrorReporter(() => {
      throw new Error('sentry down');
    });
    expect(() => reportError(new Error('x'))).not.toThrow();
  });
});
