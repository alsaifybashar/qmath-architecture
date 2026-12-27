import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import type { ConsumedEvent, Sql } from '@qmath/events';
import type { Notification } from '../events/handlers.js';
import { notificationsEventHandlers } from '../events/handlers.js';
import { createDispatcher } from './dispatcher.js';
import { render, templates } from './templates.js';
import type { NotifiedType } from './templates.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';

function recorder(respond: (text: string) => object[] = () => [{}]) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text: text.replace(/\s+/g, ' '), values });
      return { rows: respond(text) as R[] };
    },
  };
  return { tx, calls };
}

const notification = <K extends NotifiedType>(detailType: K, data?: object, kind: Notification['kind'] = null): Notification => {
  const fixture = eventFixtures[detailType];
  const event = { detailType, source: 'qmath.test', meta: fixture.meta, data: { ...fixture.data, ...data } } as unknown as ConsumedEvent<K>;
  return { userId: (event.data as { userId?: string }).userId ?? null, kind, detailType, event } as Notification;
};

type Call = { text: string; values: readonly unknown[] };
const sends = (calls: Call[]) => calls.filter((c) => c.text.includes('pgmq.send'));
const inserts = (calls: Call[]) => calls.filter((c) => c.text.includes('insert into notifications.inbox'));

describe('templates', () => {
  it('cover every detail-type the consumer hands to Notify', async () => {
    const notified = new Set<string>();
    const handlers = notificationsEventHandlers({ notify: async (_tx, n) => void notified.add(n.detailType), writeExportPart: async () => undefined });
    for (const [type, handler] of Object.entries(handlers)) {
      if (type === 'user.deleted' || type === 'user.export.requested' || type === 'config.deployed' || type === 'user.consent.changed') continue;
      const f = eventFixtures[type as keyof typeof eventFixtures];
      await (handler as (e: unknown, c: unknown) => Promise<void>)(
        { detailType: type, source: 'x', meta: f.meta, data: type === 'exam.graded' ? { ...f.data, final: true } : f.data },
        { tx: recorder().tx, replayName: null, sideEffects: true },
      );
    }
    expect([...notified].sort()).toEqual(Object.keys(templates).sort());
  });

  it('render non-empty English and Swedish text for every fixture', () => {
    for (const type of Object.keys(templates) as NotifiedType[]) {
      const f = eventFixtures[type];
      const m = (templates[type] as (d: unknown, meta: { occurredAt: string }) => { title: Record<string, string>; body: Record<string, string> })(
        f.data,
        f.meta,
      );
      for (const text of [m.title['en'], m.title['sv'], m.body['en'], m.body['sv']]) expect(text?.length, type).toBeGreaterThan(0);
    }
  });

  it('link a message that asks the student to do something to the page for it', () => {
    const { data, meta } = eventFixtures['user.created'];
    expect(templates['user.created'](data, meta).link).toBe('/courses');
    const updated = eventFixtures['recommendation.updated'];
    expect(templates['recommendation.updated'](updated.data, updated.meta).link).toBe('/dashboard');
    const unlocked = eventFixtures['achievement.unlocked'];
    expect(templates['achievement.unlocked'](unlocked.data, unlocked.meta).link).toBe('/island/progress');
  });

  it('tell of the finished island and link to it', () => {
    const { data, meta } = eventFixtures['city.level.changed'];
    expect(templates['city.level.changed']({ ...data, level: 7 }, meta)).toMatchObject({
      title: { en: 'Your island is complete', sv: 'Din ö är färdigbyggd' },
      link: '/island',
    });
  });

  it('names the day, not an hour, when an inactive account will be deleted', () => {
    const { data, meta } = eventFixtures['user.inactivity.warned'];
    const m = templates['user.inactivity.warned']({ ...data, erasureStartsAt: '2027-01-26T00:00:00Z' }, meta);
    expect(m.body.en).toContain('before 2027-01-26,');
    expect(m.body.sv).toContain('före 2027-01-26 ');
  });

  it('never put a host in a link: the app adds the language', () => {
    for (const type of Object.keys(templates) as NotifiedType[]) {
      const f = eventFixtures[type];
      expect(render(type, f.data, f.meta).link ?? '/', type).toMatch(/^\/(?!\/)/);
    }
  });
});

describe('createDispatcher', () => {
  const notify = createDispatcher({ now: () => Date.parse('2026-12-12T10:00:00Z') });

  it('writes the inbox row and queues the email in the consumer transaction', async () => {
    const { tx, calls } = recorder();
    await notify(tx, notification('payment.failed', { userId: USER }, 'billing'));
    const [insert] = inserts(calls);
    expect(insert?.values.slice(1, 4)).toEqual([USER, 'b2c', 'billing']);
    expect(insert?.values[7]).toBe(eventFixtures['payment.failed'].meta.eventId);
    const [send] = sends(calls);
    expect(send?.values[0]).toBe('notifications_email');
    const job = JSON.parse(String(send?.values[1]));
    expect(job).toMatchObject({ key: eventFixtures['payment.failed'].meta.eventId, userId: USER, kind: 'billing', detailType: 'payment.failed' });
  });

  it('notifies once per exam attempt: a regrade finds the inbox row and sends nothing', async () => {
    const first = recorder();
    await notify(first.tx, notification('exam.graded', { userId: USER, attemptId: 'att_1', final: true }, 'examResults'));
    expect(inserts(first.calls)[0]?.values.slice(6)).toEqual(['/exams/att_1/result', 'exam.graded:att_1']);
    expect(sends(first.calls)).toHaveLength(1);

    const regrade = recorder((text) => (text.includes('insert into notifications.inbox') ? [] : [{}]));
    await notify(regrade.tx, notification('exam.graded', { userId: USER, attemptId: 'att_1', final: true, score: 9 }, 'examResults'));
    expect(inserts(regrade.calls)[0]?.values[7]).toBe('exam.graded:att_1');
    expect(sends(regrade.calls)).toHaveLength(0);
  });

  it('follows the reminder channels', async () => {
    const emailOnly = recorder();
    await notify(emailOnly.tx, notification('planner.reminder.due', { userId: USER, channels: ['email'] }, 'reminders'));
    expect(inserts(emailOnly.calls)).toHaveLength(0);
    expect(sends(emailOnly.calls)).toHaveLength(1);

    expect(JSON.parse(String(sends(emailOnly.calls)[0]?.values[1])).key).toBe(
      `planner.reminder:${eventFixtures['planner.reminder.due'].data.reminderId}`,
    );

    const inappOnly = recorder();
    await notify(inappOnly.tx, notification('planner.reminder.due', { userId: USER, channels: ['inapp'] }, 'reminders'));
    expect(inserts(inappOnly.calls)).toHaveLength(1);
    expect(sends(inappOnly.calls)).toHaveLength(0);
  });

  it('in-app only kinds queue no email', async () => {
    const { tx, calls } = recorder();
    await notify(tx, notification('achievement.unlocked', { userId: USER }, 'achievements'));
    expect(inserts(calls)).toHaveLength(1);
    expect(sends(calls)).toHaveLength(0);
  });

  it('queues the ops email with no user and no inbox row', async () => {
    const { tx, calls } = recorder();
    await notify(tx, notification('ai.spend.threshold.crossed'));
    expect(inserts(calls)).toHaveLength(0);
    expect(JSON.parse(String(sends(calls)[0]?.values[1]))).toMatchObject({ userId: null, kind: null });
  });

  it('fails for a detail-type without a template, so the message is retried and dead-lettered, not dropped', async () => {
    await expect(notify(recorder().tx, { ...notification('payment.failed'), detailType: 'user.updated' } as Notification)).rejects.toThrow(
      'no template',
    );
  });

  it('propagates a database error, rolling back the whole message', async () => {
    const { tx } = recorder(() => {
      throw new Error('db down');
    });
    await expect(notify(tx, notification('payment.failed', { userId: USER }, 'billing'))).rejects.toThrow('db down');
  });
});
