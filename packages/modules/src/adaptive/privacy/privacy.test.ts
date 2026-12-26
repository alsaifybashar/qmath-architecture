import type { Sql } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { adaptivePrivacy } from './index.js';

const USER = '01JTESTADAPT1VE00000000P01';
const OTHER = '01JTESTADAPT1VE00000000P02';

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

describe('adaptivePrivacy.export', () => {
  it('returns every adaptive row class, reading only the user', async () => {
    const { tx, calls } = recorder((text) => {
      for (const t of ['mastery', 'exam_summaries', 'habits', 'recommendations', 'dashboard_summary', 'tier_projection', 'attempted_exercises', 'practice_days', 'idempotency_keys']) {
        if (new RegExp(`adaptive\\.${t}\\s`).test(text)) return [{ t }];
      }
      return [];
    });
    expect(await adaptivePrivacy.export(tx, USER)).toEqual({
      module: 'adaptive',
      mastery: [{ t: 'mastery' }],
      examSummaries: [{ t: 'exam_summaries' }],
      habits: [{ t: 'habits' }],
      recommendations: [{ t: 'recommendations' }],
      dashboard: { t: 'dashboard_summary' },
      tier: { t: 'tier_projection' },
      attemptedExercises: [{ t: 'attempted_exercises' }],
      practiceDays: [{ t: 'practice_days' }],
      idempotencyKeys: [{ t: 'idempotency_keys' }],
    });
    expect(calls).toHaveLength(9);
    expect(calls.find((c) => c.text.includes('attempted_exercises'))?.text).toContain('last_wrong_at, last_right_at');
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/where user_id = \$1/);
      expect(c.text).not.toMatch(/select \*/);
    }
  });

  it('returns empty classes for a user adaptive never saw', async () => {
    expect(await adaptivePrivacy.export(recorder().tx, USER)).toMatchObject({ mastery: [], dashboard: null, tier: null, idempotencyKeys: [] });
  });
});

describe('adaptivePrivacy.erase', () => {
  it('deletes every user-scoped table for the user only', async () => {
    const { tx, calls } = recorder(() => [{ n: 1 }]);
    const { deletedCounts } = await adaptivePrivacy.erase(tx, USER);
    expect(Object.keys(deletedCounts).sort()).toEqual(
      ['attempted_exercises', 'dashboard_summary', 'exam_summaries', 'habits', 'idempotency_keys', 'mastery', 'practice_days', 'recommendations', 'tier_projection'],
    );
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/^with gone as \(delete from "?adaptive"?\.\w+ where user_id = \$1/);
    }
  });

  it('propagates a database failure so the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(adaptivePrivacy.erase(tx, USER)).rejects.toThrow('db down');
  });
});

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];

describe.skipIf(url === undefined)('adaptivePrivacy against Postgres as qm_adaptive', () => {
  it('exports every row class, then erases until no adaptive table names the user, idempotently', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const tx: Sql = { query: async (text, values) => client.query(text, values as unknown[]) as never };
    const id = (u: string, n: number) => `${u.slice(0, 22)}${n}${n}${u.slice(-2)}`;
    try {
      await client.query('begin');
      for (const u of [USER, OTHER]) {
        const [topic, course, attempt, template, rec, item] = [1, 2, 3, 4, 5, 6].map((n) => id(u, n));
        await client.query(`insert into adaptive.mastery (user_id, topic_id, course_id, mastery, source_event_at)
          values ($1, $2, $3, 0.5, now())`, [u, topic, course]);
        await client.query(`insert into adaptive.exam_summaries (attempt_id, user_id, course_id, template_id, score, max_score, passed, final, graded_at)
          values ($1, $2, $3, $4, 5, 10, true, true, now())`, [attempt, u, course, template]);
        await client.query(`insert into adaptive.habits (user_id, day, sessions) values ($1, current_date, 1)`, [u]);
        await client.query(`insert into adaptive.recommendations (recommendation_id, user_id, item_type, item_id, reason_code, rank)
          values ($1, $2, 'lesson', $3, 'LOW_MASTERY', 0)`, [rec, u, item]);
        await client.query(`insert into adaptive.dashboard_summary (user_id) values ($1)`, [u]);
        await client.query(`insert into adaptive.tier_projection (user_id, tier, status, source_event_at) values ($1, 'premium', 'active', now())`, [u]);
        await client.query(`insert into adaptive.attempted_exercises (user_id, exercise_id) values ($1, $2)`, [u, item]);
        await client.query(`insert into adaptive.practice_days (user_id, topic_id, day, failed) values ($1, $2, current_date, false)`, [u, topic]);
        await client.query(`insert into adaptive.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at)
          values ($1 || '#k', $1, 'completed', repeat('a', 64), now() + interval '1 day')`, [u]);
      }
      await client.query('set local role qm_adaptive');
      await client.query("select set_config('qm.actor', 'system', true)");

      const exported = await adaptivePrivacy.export(tx, USER);
      for (const [key, value] of Object.entries(exported)) {
        if (key !== 'module') expect(Array.isArray(value) ? value.length : value, key).toBeTruthy();
      }

      const first = await adaptivePrivacy.erase(tx, USER);
      expect(Object.values(first.deletedCounts)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
      const second = await adaptivePrivacy.erase(tx, USER);
      expect(Object.values(second.deletedCounts).every((n) => n === 0)).toBe(true);

      await client.query('reset role');
      const left = async (u: string) => {
        const { rows: tables } = await client.query<{ t: string }>(
          `select table_name as t from information_schema.columns
            where table_schema = 'adaptive' and column_name = 'user_id' and table_name not in ('outbox', 'tombstones')`,
        );
        const found: Record<string, number> = {};
        for (const { t } of tables) {
          const { rows } = await client.query<{ n: number }>(`select count(*)::int as n from adaptive.${t} where user_id = $1`, [u]);
          if (rows[0]?.n) found[t] = rows[0].n;
        }
        return found;
      };
      expect(await left(USER)).toEqual({});
      expect(Object.keys(await left(OTHER))).toHaveLength(9);
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});
