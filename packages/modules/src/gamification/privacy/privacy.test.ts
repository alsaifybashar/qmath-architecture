import type { Sql } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { gamificationPrivacy } from './index.js';

const USER = '01JTESTGAM1F1CAT10N0000P01';
const OTHER = '01JTESTGAM1F1CAT10N0000P02';
const TABLES = ['cities', 'placements', 'achievements', 'ledger', 'islands', 'focus_sessions', 'goals', 'presence', 'campus_sharing', 'idempotency_keys'];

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

describe('gamificationPrivacy.export', () => {
  it('returns every gamification row class, reading only the user', async () => {
    const { tx, calls } = recorder((text) => {
      const t = TABLES.find((name) => new RegExp(`gamification\\.${name}\\s`).test(text));
      return t ? [{ t }] : [];
    });
    expect(await gamificationPrivacy.export(tx, USER)).toEqual({
      module: 'gamification',
      city: { t: 'cities' },
      placements: [{ t: 'placements' }],
      achievements: [{ t: 'achievements' }],
      ledger: [{ t: 'ledger' }],
      islands: [{ t: 'islands' }],
      focusSessions: [{ t: 'focus_sessions' }],
      goal: { t: 'goals' },
      presence: { t: 'presence' },
      campusSharing: { t: 'campus_sharing' },
      idempotencyKeys: [{ t: 'idempotency_keys' }],
    });
    expect(calls).toHaveLength(10);
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/where user_id = \$1/);
      expect(c.text).not.toMatch(/select \*/);
    }
  });

  it('returns empty classes for a user gamification never saw', async () => {
    expect(await gamificationPrivacy.export(recorder().tx, USER)).toMatchObject({ city: null, placements: [], ledger: [], idempotencyKeys: [] });
  });
});

describe('gamificationPrivacy.erase', () => {
  it('deletes placements before the city, then the other tables, for the user only', async () => {
    const { tx, calls } = recorder(() => [{ n: 1 }]);
    const { deletedCounts } = await gamificationPrivacy.erase(tx, USER);
    expect(Object.keys(deletedCounts)).toEqual(['placements', 'cities', 'achievements', 'ledger', 'islands', 'focus_sessions', 'goals', 'presence', 'campus_sharing', 'idempotency_keys']);
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/^with gone as \(delete from "?gamification"?\.\w+ where user_id = \$1/);
    }
  });

  it('propagates a database failure so the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(gamificationPrivacy.erase(tx, USER)).rejects.toThrow('db down');
  });
});

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];

describe.skipIf(url === undefined)('gamificationPrivacy against Postgres as qm_gamification', () => {
  it('exports every row class, then erases until no gamification table names the user, idempotently', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const tx: Sql = { query: async (text, values) => client.query(text, values as unknown[]) as never };
    const id = (u: string, n: number) => `${u.slice(0, 22)}${n}${n}${u.slice(-2)}`;
    try {
      await client.query('begin');
      for (const u of [USER, OTHER]) {
        await client.query('insert into gamification.cities (user_id) values ($1)', [u]);
        await client.query(`insert into gamification.placements (placement_id, user_id, building_type, x, y) values ($1, $2, 'house', 0, 0)`, [id(u, 1), u]);
        await client.query('insert into gamification.achievements (user_id, achievement_id, progress) values ($1, $2, 1)', [u, id(u, 2)]);
        await client.query(`insert into gamification.ledger (entry_id, user_id, source_event_id, source, points)
          values ($1, $2, $3, 'lesson.completed', 10)`, [id(u, 3), u, id(u, 4)]);
        await client.query(`insert into gamification.islands (user_id, week_start, biome, xp_per_level) values ($1, '2027-01-04', 'winter', 40)`, [u]);
        await client.query(`insert into gamification.focus_sessions (session_id, user_id, started_at, ends_at) values ($1, $2, now(), now() + interval '15 minutes')`, [id(u, 5), u]);
        await client.query('insert into gamification.goals (user_id, daily_xp) values ($1, 20)', [u]);
        await client.query(`insert into gamification.presence (user_id, course_id, campus) values ($1, 'C', 'liu')`, [u]);
        await client.query(`insert into gamification.campus_sharing (user_id, policy_version, granted_at) values ($1, '2026-12-01', now())`, [u]);
        await client.query(`insert into gamification.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at)
          values ($1 || '#k', $1, 'completed', repeat('a', 64), now() + interval '1 day')`, [u]);
      }
      await client.query('set local role qm_gamification');
      await client.query("select set_config('qm.actor', 'system', true)");

      const exported = await gamificationPrivacy.export(tx, USER);
      for (const [key, value] of Object.entries(exported)) {
        if (key !== 'module') expect(Array.isArray(value) ? value.length : value, key).toBeTruthy();
      }

      const first = await gamificationPrivacy.erase(tx, USER);
      expect(first.deletedCounts).toEqual({ placements: 1, cities: 1, achievements: 1, ledger: 1, islands: 1, focus_sessions: 1, goals: 1, presence: 1, campus_sharing: 1, idempotency_keys: 1 });
      const second = await gamificationPrivacy.erase(tx, USER);
      expect(Object.values(second.deletedCounts).every((n) => n === 0)).toBe(true);

      await client.query('reset role');
      const left = async (u: string) => {
        const { rows: tables } = await client.query<{ t: string }>(
          `select table_name as t from information_schema.columns
            where table_schema = 'gamification' and column_name = 'user_id' and table_name not in ('outbox', 'tombstones')`,
        );
        const found: Record<string, number> = {};
        for (const { t } of tables) {
          const { rows } = await client.query<{ n: number }>(`select count(*)::int as n from gamification.${t} where user_id = $1`, [u]);
          if (rows[0]?.n) found[t] = rows[0].n;
        }
        return found;
      };
      expect(await left(USER)).toEqual({});
      expect(Object.keys(await left(OTHER)).sort()).toEqual([...TABLES].sort());
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});
