import { checkMaintenance } from '@qmath/server';
import { createMetrics, setErrorReporter, type ErrorContext, type MetricEvent } from '@qmath/server/obs';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor, ModuleDb } from '../../db.js';
import { plannerMaintenance, reportPlannerError, reportPlannerQueueMetrics } from './index.js';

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

describe('plannerMaintenance', () => {
  it('answers 503 MAINTENANCE on planner routes but never on health', async () => {
    const checker = plannerMaintenance(fakeDb(() => [{ enabled: true }]).db);
    const problem = await checkMaintenance(checker, 'planner', 'GET', '/api/planner/v1/items');
    expect(problem?.status).toBe(503);
    expect(problem?.code).toBe('MAINTENANCE');
    expect(await checkMaintenance(checker, 'planner', 'GET', '/api/planner/v1/health')).toBeUndefined();
  });

  it('is off when no row exists, and reports a failed refresh while serving the default', async () => {
    expect((await plannerMaintenance(fakeDb(() => []).db).get()).enabled).toBe(false);
    const { reported } = capture();
    expect((await plannerMaintenance(fakeDb(() => new Error('timeout')).db).get()).enabled).toBe(false);
    expect(reported[0]?.context.module).toBe('planner');
  });
});

describe('reportPlannerQueueMetrics', () => {
  it('gauges the dead-letter depth with the module dimension only and logs the queue depth', async () => {
    const { db, seen } = fakeDb(() => [{ depth: '4', dlq: '2' }]);
    const { events, metrics } = capture();
    const logged: unknown[] = [];
    const logger = { info: (_: string, f?: object) => logged.push(f) } as never;
    expect(await reportPlannerQueueMetrics({ db, metrics, logger })).toEqual({ depth: 4, deadLetterDepth: 2 });
    expect(seen[0]?.actor.kind).toBe('system');
    expect(seen[0]?.text).toMatch(/q_planner_events\b[\s\S]*q_planner_events_dlq/);
    expect(events).toEqual([{ name: 'dead_letter_depth', kind: 'gauge', unit: 'messages', value: 2, dimensions: { module: 'planner' } }]);
    expect(logged).toEqual([{ type: 'queue_depth', module: 'planner', queue: 'planner_events', depth: 4, deadLetterDepth: 2 }]);
  });

  it('reports a database failure to Sentry with the module tag, emits no gauge and rethrows', async () => {
    const boom = new Error('connection refused');
    const { events, reported, metrics } = capture();
    await expect(reportPlannerQueueMetrics({ db: fakeDb(() => boom).db, metrics })).rejects.toBe(boom);
    expect(events).toEqual([]);
    expect(reported).toEqual([{ error: boom, context: { module: 'planner', correlationId: undefined } }]);
  });
});

describe('reportPlannerError', () => {
  it('tags the module and correlation ID', () => {
    const { reported } = capture();
    reportPlannerError('x', '01JTESTC0RR000000000000000');
    expect(reported[0]?.context).toEqual({ module: 'planner', correlationId: '01JTESTC0RR000000000000000' });
  });
});

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Read-only, in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];

describe.skipIf(url === undefined)('reportPlannerQueueMetrics against Postgres as qm_planner', () => {
  it('can read both queue tables', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query('begin');
      await client.query('set local role qm_planner');
      await client.query("select set_config('qm.actor', 'system', true)");
      const db: ModuleDb = { run: async (_actor, fn) => fn({ query: (text, values) => client.query(text, values as unknown[]) as never }), end: async () => undefined };
      const { metrics } = capture();
      const result = await reportPlannerQueueMetrics({ db, metrics });
      expect(result.depth).toBeGreaterThanOrEqual(0);
      expect(result.deadLetterDepth).toBeGreaterThanOrEqual(0);
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});
