import { checkMaintenance, ProblemError } from '@qmath/server';
import { createMetrics, setErrorReporter, type ErrorContext, type MetricEvent } from '@qmath/server/obs';
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor, ModuleDb } from '../../db.js';
import { profileHealth, profileMaintenance, reportInactivityFailures, reportProfileError, reportProfileQueueMetrics } from './index.js';

function fakeDb(answer: (text: string) => object[] | Error) {
  const seen: { actor: Actor; text: string }[] = [];
  const db: ModuleDb = {
    async run(actor, fn) {
      return fn({
        query: async (text: string) => {
          seen.push({ actor, text });
          const rows = answer(text);
          if (rows instanceof Error) throw rows;
          return { rows } as never;
        },
      });
    },
    end: async () => undefined,
  };
  return { db, seen };
}

function capture() {
  const events: MetricEvent[] = [];
  const reported: { error: unknown; context: ErrorContext }[] = [];
  setErrorReporter((error, context) => reported.push({ error, context }));
  return { events, reported, metrics: createMetrics({ sink: (e) => events.push(e), strict: true }) };
}

afterEach(() => setErrorReporter(undefined));

describe('profileHealth', () => {
  it('checks configuration and one select on the profile schema as the system actor', async () => {
    const { db, seen } = fakeDb(() => []);
    expect(await profileHealth({ db, configured: () => true, version: 'abc' })()).toEqual({
      status: 200,
      body: { status: 'ok', module: 'profile', version: 'abc' },
    });
    expect(seen).toEqual([{ actor: { kind: 'system' }, text: 'select 1 from profile.maintenance_state limit 1' }]);
  });

  it('answers DEPENDENCY_UNAVAILABLE without touching the database when configuration is missing', async () => {
    const { db, seen } = fakeDb(() => []);
    const error = await profileHealth({ db, configured: () => false, version: 'abc' })().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProblemError);
    expect((error as ProblemError).code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(seen).toEqual([]);
  });

  it('answers DEPENDENCY_UNAVAILABLE when Postgres fails', async () => {
    const error = await profileHealth({ db: fakeDb(() => new Error('down')).db, configured: () => true, version: 'abc' })().catch((e: unknown) => e);
    expect((error as ProblemError).code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});

describe('profileMaintenance', () => {
  it('answers 503 MAINTENANCE on profile routes but never on health', async () => {
    const checker = profileMaintenance(fakeDb(() => [{ enabled: true }]).db);
    const problem = await checkMaintenance(checker, 'profile', 'GET', '/api/profile/v1/me');
    expect(problem?.status).toBe(503);
    expect(problem?.code).toBe('MAINTENANCE');
    expect(await checkMaintenance(checker, 'profile', 'GET', '/api/profile/v1/health')).toBeUndefined();
  });

  it('is off when no row exists, and reports a failed refresh while serving the default', async () => {
    expect((await profileMaintenance(fakeDb(() => []).db).get()).enabled).toBe(false);
    const { reported } = capture();
    expect((await profileMaintenance(fakeDb(() => new Error('timeout')).db).get()).enabled).toBe(false);
    expect(reported[0]?.context.module).toBe('profile');
  });
});

describe('reportProfileQueueMetrics', () => {
  it('gauges the dead-letter depth with the module dimension only and logs the queue depth', async () => {
    const { db, seen } = fakeDb(() => [{ depth: '4', dlq: '2' }]);
    const { events, metrics } = capture();
    const logged: unknown[] = [];
    const logger = { info: (_: string, f?: object) => logged.push(f) } as never;
    expect(await reportProfileQueueMetrics({ db, metrics, logger })).toEqual({ depth: 4, deadLetterDepth: 2 });
    expect(seen[0]?.text).toMatch(/q_profile_events\b[\s\S]*q_profile_events_dlq/);
    expect(events).toEqual([{ name: 'dead_letter_depth', kind: 'gauge', unit: 'messages', value: 2, dimensions: { module: 'profile' } }]);
    expect(logged).toEqual([{ type: 'queue_depth', module: 'profile', queue: 'profile_events', depth: 4, deadLetterDepth: 2 }]);
  });

  it('reports a database failure to Sentry with the module tag, emits no gauge and rethrows', async () => {
    const boom = new Error('connection refused');
    const { events, reported, metrics } = capture();
    await expect(reportProfileQueueMetrics({ db: fakeDb(() => boom).db, metrics })).rejects.toBe(boom);
    expect(events).toEqual([]);
    expect(reported).toEqual([{ error: boom, context: { module: 'profile', correlationId: undefined } }]);
  });
});

describe('reportProfileError', () => {
  it('tags the module and correlation ID', () => {
    const { reported } = capture();
    reportProfileError('x', '01JTESTC0RR000000000000000');
    expect(reported[0]?.context).toEqual({ module: 'profile', correlationId: '01JTESTC0RR000000000000000' });
  });
});

describe('reportInactivityFailures', () => {
  it('raises one profile alert when the last run counted a failure', async () => {
    const { reported } = capture();
    const { db, seen } = fakeDb(() => [{ failures: 2 }]);
    expect(await reportInactivityFailures(db)).toEqual({ failures: 2 });
    expect(reported).toHaveLength(1);
    expect(reported[0]?.context).toMatchObject({ module: 'profile' });
    expect(seen[0]?.actor).toEqual({ kind: 'system' });
  });

  it('raises nothing for no failure or no stored run', async () => {
    const { reported } = capture();
    expect(await reportInactivityFailures(fakeDb(() => [{ failures: 0 }]).db)).toEqual({ failures: 0 });
    expect(await reportInactivityFailures(fakeDb(() => []).db)).toEqual({ failures: 0 });
    expect(reported).toHaveLength(0);
  });

  it('lets a database error reach the job runner, which reports it once', async () => {
    const { reported } = capture();
    await expect(reportInactivityFailures(fakeDb(() => new Error('db down')).db)).rejects.toThrow('db down');
    expect(reported).toHaveLength(0);
  });
});
