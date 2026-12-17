import type { Sql } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { tutorPrivacy } from './index.js';

const USER = '01JTESTTVT0R000000000000P1';

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      return { rows: respond(text) as R[] };
    },
  };
  return { tx, calls };
}

describe('tutorPrivacy.export', () => {
  it('returns every tutor row class, reading only the user', async () => {
    const { tx, calls } = recorder((text) => {
      if (text.includes('tutor.conversations')) return [{ conversation_id: 'c1' }];
      if (text.includes('tutor.messages')) return [{ message_id: 'm1' }, { message_id: 'm2' }];
      if (text.includes('tutor.usage_counters')) return [{ period: 'day' }];
      if (text.includes('tutor.reservations')) return [{ reservation_id: 'r1' }];
      if (text.includes('tutor.exam_locks')) return [{ attempt_id: 'a1' }];
      if (text.includes('tutor.tier_projection')) return [{ tier: 'paid' }];
      if (text.includes('tutor.pending_ai_grading')) return [{ request_id: 'g1' }];
      if (text.includes('tutor.idempotency_keys')) return [{ scoped_key: `${USER}#k` }];
      return [];
    });
    expect(await tutorPrivacy.export(tx, USER)).toEqual({
      module: 'tutor',
      conversations: [{ conversation_id: 'c1' }],
      messages: [{ message_id: 'm1' }, { message_id: 'm2' }],
      usage: [{ period: 'day' }],
      reservations: [{ reservation_id: 'r1' }],
      examLock: { attempt_id: 'a1' },
      tier: { tier: 'paid' },
      pendingAiGrading: [{ request_id: 'g1' }],
      idempotencyKeys: [{ scoped_key: `${USER}#k` }],
    });
    expect(calls).toHaveLength(8);
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/where user_id = \$1/);
      expect(c.text).not.toMatch(/select \*/);
    }
  });

  it('returns empty classes for a user with no tutor rows', async () => {
    expect(await tutorPrivacy.export(recorder().tx, USER)).toMatchObject({ conversations: [], examLock: null, tier: null });
  });
});

describe('tutorPrivacy.erase', () => {
  it('deletes every row class for the user only and keeps open reservations for the sweep', async () => {
    const { tx, calls } = recorder(() => [{ n: 1 }]);
    const { deletedCounts } = await tutorPrivacy.erase(tx, USER);
    expect(Object.keys(deletedCounts).sort()).toEqual(
      ['conversations', 'exam_locks', 'idempotency_keys', 'messages', 'pending_ai_grading', 'reservations', 'tier_projection', 'usage_counters'],
    );
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/^with gone as \(delete from "?tutor"?\.\w+ where user_id = \$1/);
    }
    expect(calls.find((c) => c.text.includes('tutor.reservations'))?.text).toContain("status <> 'reserved'");
  });

  it('propagates a database failure so the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(tutorPrivacy.erase(tx, USER)).rejects.toThrow('db down');
  });
});

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];

describe.skipIf(url === undefined)('tutorPrivacy against Postgres as qm_tutor', () => {
  it('exports every row class, then erases until no tutor table names the user, idempotently', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const tx: Sql = { query: async (text, values) => client.query(text, values as unknown[]) as never };
    const conv = '01JTESTTVT0RC0NV0000000001';
    try {
      await client.query('begin');
      await client.query(`insert into tutor.ai_limits (version, global_cap_micros, free_pool_micros, paid_pool_micros, reason, created_by)
        values (2147483000, 0, 0, 0, 'test', 'ai-cap-recompute') on conflict do nothing`);
      await client.query(`insert into tutor.spend_pools (month, tier, cap_micros, limits_version)
        values ('2000-01-01', 'free', 0, 2147483000) on conflict do nothing`);
      await client.query(`insert into tutor.conversations (conversation_id, user_id, locale) values ($1, $2, 'sv')`, [conv, USER]);
      await client.query(`insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed)
        values ('01JTESTTVT0RMSG00000000001', $1, $2, 'student', 'synthetic question')`, [conv, USER]);
      await client.query(`insert into tutor.usage_counters (user_id, period, period_start) values ($1, 'day', current_date)`, [USER]);
      await client.query(`insert into tutor.reservations (reservation_id, user_id, month, tier, amount_micros, actual_micros, status)
        values ('01JTESTTVT0RRES00000000001', $1, '2000-01-01', 'free', 5, 5, 'settled'),
               ('01JTESTTVT0RRES00000000002', $1, '2000-01-01', 'free', 5, null, 'reserved')`, [USER]);
      await client.query(`insert into tutor.exam_locks (user_id, attempt_id, locked_until)
        values ($1, '01JTESTTVT0RATT00000000001', now())`, [USER]);
      await client.query(`insert into tutor.tier_projection (user_id, tier, source_event_at) values ($1, 'paid', now())`, [USER]);
      await client.query(`insert into tutor.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at)
        values ($1 || '#k', $1, 'completed', repeat('a', 64), now() + interval '1 day')`, [USER]);
      await client.query(`insert into tutor.pending_ai_grading (pending_id, envelope) values ('01JTESTTVT0RPND00000000001', $1)`, [
        JSON.stringify({ 'detail-type': 'ai.grading.requested', data: { requestId: '01JTESTTVT0RREQ00000000001', userId: USER, tier: 'premium' } }),
      ]);
      await client.query('set local role qm_tutor');
      await client.query("select set_config('qm.actor', 'system', true)");

      const exported = await tutorPrivacy.export(tx, USER);
      for (const [key, value] of Object.entries(exported)) {
        if (key !== 'module') expect(Array.isArray(value) ? value.length : value, key).toBeTruthy();
      }

      const first = await tutorPrivacy.erase(tx, USER);
      expect(first.deletedCounts).toEqual({
        messages: 1, conversations: 1, usage_counters: 1, reservations: 1, exam_locks: 1, tier_projection: 1, pending_ai_grading: 1, idempotency_keys: 1,
      });
      const second = await tutorPrivacy.erase(tx, USER);
      expect(Object.values(second.deletedCounts).every((n) => n === 0)).toBe(true);

      await client.query('reset role');
      const { rows: tables } = await client.query<{ t: string }>(
        `select table_name as t from information_schema.columns
          where table_schema = 'tutor' and column_name = 'user_id' and table_name not in ('outbox', 'tombstones')`,
      );
      const left: Record<string, number> = {};
      for (const { t } of tables) {
        const { rows } = await client.query<{ n: number }>(`select count(*)::int as n from tutor.${t} where user_id = $1`, [USER]);
        if (rows[0]?.n) left[t] = rows[0].n;
      }
      // Only the open reservation stays, for the sweep and the tombstone purge.
      expect(left).toEqual({ reservations: 1 });
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});
