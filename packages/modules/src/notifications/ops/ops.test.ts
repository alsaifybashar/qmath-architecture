import { createMetrics, setErrorReporter, type ErrorContext, type MetricEvent } from '@qmath/server/obs';
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor, ModuleDb } from '../../db.js';
import { notificationsMaintenance, reportNotificationsError, reportNotificationsQueueMetrics } from './index.js';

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

describe('reportNotificationsQueueMetrics', () => {
  it('reads all three queues and their DLQs as the system actor and gauges the summed dead-letter depth', async () => {
    const { db, seen } = fakeDb((text) => [text.includes('notifications_email') ? { depth: '3', dlq: '1' } : { depth: '0', dlq: '2' }]);
    const { events, metrics } = capture();
    const logged: unknown[] = [];
    const logger = { info: (_: string, f?: object) => logged.push(f) } as never;
    const depths = await reportNotificationsQueueMetrics({ db, metrics, logger });
    expect(depths).toEqual([
      { queue: 'notifications_events', depth: 0, deadLetterDepth: 2 },
      { queue: 'notifications_email', depth: 3, deadLetterDepth: 1 },
      { queue: 'notifications_feedback', depth: 0, deadLetterDepth: 2 },
    ]);
    expect(seen.every((s) => s.actor.kind === 'system')).toBe(true);
    expect(seen.map((s) => s.text).join()).toMatch(/q_notifications_events_dlq[\s\S]*q_notifications_email_dlq[\s\S]*q_notifications_feedback_dlq/);
    expect(events).toEqual([{ name: 'dead_letter_depth', kind: 'gauge', unit: 'messages', value: 5, dimensions: { module: 'notifications' } }]);
    expect(logged).toHaveLength(3);
  });

  it('reports a database failure to Sentry with the module tag, emits no gauge and rethrows', async () => {
    const boom = new Error('connection refused');
    const { db } = fakeDb(() => boom);
    const { events, reported, metrics } = capture();
    await expect(reportNotificationsQueueMetrics({ db, metrics })).rejects.toBe(boom);
    expect(events).toEqual([]);
    expect(reported).toEqual([{ error: boom, context: { module: 'notifications', correlationId: undefined } }]);
  });
});

describe('reportNotificationsError', () => {
  it('tags the module and correlation ID', () => {
    const { reported } = capture();
    reportNotificationsError('x', '01JTESTC0RR000000000000000');
    expect(reported[0]?.context).toEqual({ module: 'notifications', correlationId: '01JTESTC0RR000000000000000' });
  });
});

describe('notificationsMaintenance', () => {
  it('serves the stored flag and reports a failed refresh while keeping the default', async () => {
    const { reported } = capture();
    const on = notificationsMaintenance(fakeDb(() => [{ enabled: true }]).db);
    expect((await on.get()).enabled).toBe(true);
    const failing = notificationsMaintenance(fakeDb(() => new Error('timeout')).db);
    expect((await failing.get()).enabled).toBe(false);
    expect(reported[0]?.context.module).toBe('notifications');
  });
});
