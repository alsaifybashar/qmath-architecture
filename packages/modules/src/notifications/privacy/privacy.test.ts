import { describe, expect, it } from 'vitest';
import type { Sql } from '@qmath/events';
import { notificationsPrivacy } from './index.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text: text.replace(/\s+/g, ' '), values });
      return { rows: respond(text) as R[] };
    },
  };
  return { tx, calls };
}

describe('notificationsPrivacy', () => {
  it('erases inbox, preferences, erasure events, idempotency keys and queued, dead-lettered or archived email jobs, never suppressions', async () => {
    const { tx, calls } = recorder(() => [{ n: 2 }]);
    const { deletedCounts } = await notificationsPrivacy.erase(tx, USER);
    expect(deletedCounts).toEqual({ inbox: 2, preferences: 2, erasure_events: 2, idempotency_keys: 2, email_jobs: 6 });
    expect(calls.every((c) => c.values.length === 1 && c.values[0] === USER)).toBe(true);
    for (const target of ['notifications.inbox', 'notifications.preferences', 'notifications.erasure_events', '"notifications".idempotency_keys', 'pgmq.q_notifications_email ', 'pgmq.q_notifications_email_dlq', 'pgmq.a_notifications_email']) {
      expect(calls.some((c) => c.text.includes(`delete from ${target}`)), target).toBe(true);
    }
    expect(calls.some((c) => c.text.includes('suppressions'))).toBe(false);
  });

  it('is idempotent: a repeat reports zeros', async () => {
    const { deletedCounts } = await notificationsPrivacy.erase(recorder(() => [{ n: 0 }]).tx, USER);
    expect(Object.values(deletedCounts).every((n) => n === 0)).toBe(true);
  });

  it('exports the inbox and preferences of that user only', async () => {
    const { tx, calls } = recorder((text) => (text.includes('notifications.preferences') ? [{ reminders: false }] : [{ notification_id: 'n1' }]));
    expect(await notificationsPrivacy.export(tx, USER)).toEqual({ module: 'notifications', inbox: [{ notification_id: 'n1' }], preferences: { reminders: false } });
    expect(calls.every((c) => c.values[0] === USER && c.text.includes('where user_id = $1'))).toBe(true);
  });

  it('exports null preferences when the user never set any', async () => {
    expect((await notificationsPrivacy.export(recorder().tx, USER))['preferences']).toBeNull();
  });
});
