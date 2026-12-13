import type { Sql } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { analyticsPrivacy } from './index.js';

const USER = '01JTESTANA1YT1CS000000P001';
const OTHER = '01JTESTANA1YT1CS000000P002';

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

describe('analyticsPrivacy.export', () => {
  it('returns every analytics row class, looked up from the user only', async () => {
    const { tx, calls } = recorder((text) => {
      if (text.startsWith('select pseudo_id')) return [{ pseudo_id: 'p1' }];
      if (text.includes('analytics.consent')) return [{ analytics: true }];
      if (text.includes('analytics.events_raw')) return [{ name: 'lesson.completed' }];
      if (text.includes('analytics.daily_activity')) return [{ day: '2026-12-01' }];
      if (text.includes('analytics.ux_funnel')) return [{ funnel: 'signup' }];
      if (text.includes('analytics.tutor_topics')) return [{ topic_id: 't1' }];
      if (text.includes('analytics.idempotency_keys')) return [{ scoped_key: 'k' }];
      return [];
    });
    expect(await analyticsPrivacy.export(tx, USER)).toEqual({
      module: 'analytics',
      pseudoId: 'p1',
      consent: { analytics: true },
      events: [{ name: 'lesson.completed' }],
      dailyActivity: [{ day: '2026-12-01' }],
      uxFunnel: [{ funnel: 'signup' }],
      tutorTopics: [{ topic_id: 't1' }],
      idempotencyKeys: [{ scoped_key: 'k' }],
    });
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/where (user_id = \$1|pseudo_id in \(select pseudo_id from analytics\.pseudonyms where user_id = \$1\))/);
      expect(c.text).not.toMatch(/select \*/);
    }
  });

  it('returns empty classes for a user analytics never saw', async () => {
    expect(await analyticsPrivacy.export(recorder().tx, USER)).toMatchObject({ pseudoId: null, consent: null, events: [] });
  });
});

describe('analyticsPrivacy.erase', () => {
  it('deletes the rows under the pseudonym before the mapping, then the consent copy and idempotency keys', async () => {
    const { tx, calls } = recorder(() => [{ n: 1 }]);
    const { deletedCounts } = await analyticsPrivacy.erase(tx, USER);
    expect(Object.keys(deletedCounts)).toEqual(
      ['events_raw', 'daily_activity', 'ux_funnel', 'tutor_topics', 'pseudonyms', 'consent', 'idempotency_keys'],
    );
    for (const c of calls) expect(c.values).toEqual([USER]);
    expect(calls.some((c) => c.text.includes('daily_aggregates'))).toBe(false);
  });

  it('propagates a database failure so the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(analyticsPrivacy.erase(tx, USER)).rejects.toThrow('db down');
  });
});

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];

describe.skipIf(url === undefined)('analyticsPrivacy against Postgres as qm_analytics', () => {
  it('exports every row class, then erases until nothing links to the user, idempotently', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const tx: Sql = { query: async (text, values) => client.query(text, values as unknown[]) as never };
    try {
      await client.query('begin');
      await client.query('select analytics.create_partitions(0)');
      const { rows } = await client.query<{ user_id: string; pseudo_id: string }>(
        `insert into analytics.pseudonyms (user_id) values ($1), ($2) returning user_id, pseudo_id`, [USER, OTHER],
      );
      const pseudo = (u: string) => rows.find((r) => r.user_id === u)?.pseudo_id ?? '';
      for (const u of [USER, OTHER]) {
        const p = pseudo(u);
        const id = (n: number) => `${u.slice(0, 22)}${n}${n}${u.slice(-2)}`;
        await client.query(`insert into analytics.consent (user_id, analytics, device_signals, policy_version, source_event_at)
          values ($1, true, true, 'v1', now())`, [u]);
        await client.query(`insert into analytics.events_raw (event_id, pseudo_id, category, name, device, occurred_at)
          values ($1, $2, 'deviceSignals', 'device.sample', '{"theme":"dark"}', now())`, [id(1), p]);
        await client.query(`insert into analytics.daily_activity (pseudo_id, day, lessons_completed) values ($1, current_date, 2)`, [p]);
        await client.query(`insert into analytics.ux_funnel (pseudo_id, day, funnel, step, reached) values ($1, current_date, 'signup', 'done', 1)`, [p]);
        await client.query(`insert into analytics.tutor_topics (pseudo_id, day, topic_id, questions) values ($1, current_date, $2, 1)`, [p, id(2)]);
        await client.query(`insert into analytics.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at)
          values ($1 || '#k', $1, 'completed', repeat('a', 64), now() + interval '1 day')`, [u]);
      }
      await client.query(`insert into analytics.daily_aggregates (day, metric, value, subjects) values ('2000-01-01', 'test.metric', 1, 10)`);
      await client.query('set local role qm_analytics');
      await client.query("select set_config('qm.actor', 'system', true)");

      const exported = await analyticsPrivacy.export(tx, USER);
      expect(exported['pseudoId']).toBe(pseudo(USER));
      for (const [key, value] of Object.entries(exported)) {
        if (key !== 'module') expect(Array.isArray(value) ? value.length : value, key).toBeTruthy();
      }

      const first = await analyticsPrivacy.erase(tx, USER);
      expect(first.deletedCounts).toEqual({
        events_raw: 1, daily_activity: 1, ux_funnel: 1, tutor_topics: 1, pseudonyms: 1, consent: 1, idempotency_keys: 1,
      });
      const second = await analyticsPrivacy.erase(tx, USER);
      expect(Object.values(second.deletedCounts).every((n) => n === 0)).toBe(true);
      expect(await analyticsPrivacy.export(tx, USER)).toMatchObject({ pseudoId: null, consent: null, events: [], idempotencyKeys: [] });

      await client.query('reset role');
      const left = async (column: string, value: string) => {
        const { rows: tables } = await client.query<{ t: string }>(
          `select distinct table_name as t from information_schema.columns c join pg_class k on k.relname = c.table_name
             join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'analytics'
            where c.table_schema = 'analytics' and c.column_name = $1 and not k.relispartition and k.relkind in ('r', 'p')
              and c.table_name not in ('outbox', 'tombstones')`,
          [column],
        );
        const found: Record<string, number> = {};
        for (const { t } of tables) {
          const { rows: n } = await client.query<{ n: number }>(`select count(*)::int as n from analytics.${t} where ${column} = $1`, [value]);
          if (n[0]?.n) found[t] = n[0].n;
        }
        return found;
      };
      expect(await left('user_id', USER)).toEqual({});
      expect(await left('pseudo_id', pseudo(USER))).toEqual({});
      expect(await left('user_id', OTHER)).toEqual({ consent: 1, idempotency_keys: 1, pseudonyms: 1 });
      expect(await left('pseudo_id', pseudo(OTHER))).toEqual({ daily_activity: 1, events_raw: 1, pseudonyms: 1, tutor_topics: 1, ux_funnel: 1 });
      const { rows: agg } = await client.query(`select 1 from analytics.daily_aggregates where metric = 'test.metric'`);
      expect(agg).toHaveLength(1);
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});
