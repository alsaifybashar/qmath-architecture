import { checkMaintenance, ProblemError } from '@qmath/server';
import { createMetrics, setErrorReporter, type ErrorContext, type MetricEvent } from '@qmath/server/obs';
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor, ModuleDb } from '../../db.js';
import { adminHealthProbe, adminMaintenance, reportAdminError, reportAdminQueueMetrics } from './index.js';

function fakeDb(answer: (text: string) => object[] | Error) {
  const seen: { actor: Actor; text: string; values?: readonly unknown[] }[] = [];
  const db: ModuleDb = {
    async run(actor, fn) {
      return fn({
        query: async (text: string, values?: readonly unknown[]) => {
          seen.push({ actor, text, ...(values ? { values } : {}) });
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

describe('adminHealthProbe', () => {
  it('checks configuration and one select on the admin schema as the system actor', async () => {
    const { db, seen } = fakeDb(() => []);
    expect(await adminHealthProbe({ db, configured: () => true, version: 'abc' })()).toEqual({ status: 'ok', module: 'admin', version: 'abc' });
    expect(seen).toEqual([{ actor: { kind: 'system' }, text: 'select 1 from admin.maintenance limit 1' }]);
  });

  it('answers DEPENDENCY_UNAVAILABLE without touching the database when configuration is missing', async () => {
    const { db, seen } = fakeDb(() => []);
    const error = await adminHealthProbe({ db, configured: () => false, version: 'abc' })().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProblemError);
    expect((error as ProblemError).code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(seen).toEqual([]);
  });

  it('answers DEPENDENCY_UNAVAILABLE when Postgres fails', async () => {
    const { db } = fakeDb(() => new Error('connection refused'));
    const error = await adminHealthProbe({ db, configured: () => true, version: 'abc' })().catch((e: unknown) => e);
    expect((error as ProblemError).code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});

describe('adminMaintenance', () => {
  it("reads the admin module's own row and serves it with the stored message", async () => {
    const { db, seen } = fakeDb(() => [
      { module: 'admin', enabled: true, until: new Date('2026-12-13T10:00:00Z'), message_en: 'Back soon', message_sv: 'Snart tillbaka' },
    ]);
    expect(await adminMaintenance(db).get()).toEqual({
      enabled: true,
      until: '2026-12-13T10:00:00.000Z',
      message: { en: 'Back soon', sv: 'Snart tillbaka' },
    });
    expect(seen[0]?.values).toEqual(['admin']);
    expect(seen[0]?.actor).toEqual({ kind: 'system' });
  });

  it('answers 503 MAINTENANCE on the admin consumer route and never on /api/admin routes', async () => {
    const checker = adminMaintenance(fakeDb(() => [{ module: 'admin', enabled: true, until: null, message_en: null, message_sv: null }]).db);
    const problem = await checkMaintenance(checker, 'admin', 'POST', '/api/internal/consumers/admin');
    expect(problem?.status).toBe(503);
    expect(problem?.code).toBe('MAINTENANCE');
    expect(await checkMaintenance(checker, 'admin', 'PUT', '/api/admin/v1/maintenance/admin')).toBeUndefined();
  });

  it('is off when no row exists, and reports a failed refresh while serving the default', async () => {
    expect((await adminMaintenance(fakeDb(() => []).db).get()).enabled).toBe(false);
    const { reported } = capture();
    expect((await adminMaintenance(fakeDb(() => new Error('timeout')).db).get()).enabled).toBe(false);
    expect(reported[0]?.context.module).toBe('admin');
  });
});

describe('reportAdminQueueMetrics', () => {
  it('gauges the dead-letter depth with the module dimension only', async () => {
    const { db } = fakeDb(() => [{ depth: '4', dlq: '2' }]);
    const { events, metrics } = capture();
    expect(await reportAdminQueueMetrics({ db, metrics })).toEqual({ depth: 4, deadLetterDepth: 2 });
    expect(events).toEqual([{ name: 'dead_letter_depth', kind: 'gauge', unit: 'messages', value: 2, dimensions: { module: 'admin' } }]);
  });

  it('reports a database failure to Sentry with the module tag, emits no gauge and rethrows', async () => {
    const boom = new Error('connection refused');
    const { events, reported, metrics } = capture();
    await expect(reportAdminQueueMetrics({ db: fakeDb(() => boom).db, metrics })).rejects.toBe(boom);
    expect(events).toEqual([]);
    expect(reported).toEqual([{ error: boom, context: { module: 'admin', correlationId: undefined } }]);
  });
});

describe('reportAdminError', () => {
  it('tags the module and correlation ID', () => {
    const { reported } = capture();
    reportAdminError('x', '01JTESTC0RR000000000000000');
    expect(reported[0]?.context).toEqual({ module: 'admin', correlationId: '01JTESTC0RR000000000000000' });
  });
});
