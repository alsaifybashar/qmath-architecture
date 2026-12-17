import { createMetrics, setErrorReporter, type ErrorContext, type MetricEvent } from '@qmath/server/obs';
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor, ModuleDb } from '../../db.js';
import { billingMaintenance, reportBillingError, reportBillingQueueMetrics } from './index.js';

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

describe('reportBillingQueueMetrics', () => {
  it('reads both queues and their DLQs as the system actor and gauges the summed dead-letter depth', async () => {
    const { db, seen } = fakeDb((text) => [text.includes('billing_stripe') ? { depth: '3', dlq: '1' } : { depth: '0', dlq: '2' }]);
    const { events, metrics } = capture();
    const logged: unknown[] = [];
    const logger = { info: (_: string, f?: object) => logged.push(f) } as never;
    const depths = await reportBillingQueueMetrics({ db, metrics, logger });
    expect(depths).toEqual([
      { queue: 'billing_events', depth: 0, deadLetterDepth: 2 },
      { queue: 'billing_stripe', depth: 3, deadLetterDepth: 1 },
    ]);
    expect(seen.every((s) => s.actor.kind === 'system')).toBe(true);
    expect(seen.map((s) => s.text).join()).toMatch(/q_billing_events_dlq[\s\S]*q_billing_stripe_dlq/);
    expect(events).toEqual([{ name: 'dead_letter_depth', kind: 'gauge', unit: 'messages', value: 3, dimensions: { module: 'billing' } }]);
    expect(logged).toHaveLength(2);
  });

  it('reports a database failure to Sentry with the module tag, emits no gauge and rethrows', async () => {
    const boom = new Error('connection refused');
    const { db } = fakeDb(() => boom);
    const { events, reported, metrics } = capture();
    await expect(reportBillingQueueMetrics({ db, metrics })).rejects.toBe(boom);
    expect(events).toEqual([]);
    expect(reported).toEqual([{ error: boom, context: { module: 'billing', correlationId: undefined } }]);
  });
});

describe('reportBillingError', () => {
  it('tags the module and correlation ID', () => {
    const { reported } = capture();
    reportBillingError('x', '01JTESTC0RR000000000000000');
    expect(reported[0]?.context).toEqual({ module: 'billing', correlationId: '01JTESTC0RR000000000000000' });
  });
});

describe('billingMaintenance', () => {
  it('serves the stored flag and reports a failed refresh while keeping the default', async () => {
    const { reported } = capture();
    const on = billingMaintenance(fakeDb(() => [{ enabled: true }]).db);
    expect((await on.get()).enabled).toBe(true);
    const failing = billingMaintenance(fakeDb(() => new Error('timeout')).db);
    expect((await failing.get()).enabled).toBe(false);
    expect(reported[0]?.context.module).toBe('billing');
  });
});
