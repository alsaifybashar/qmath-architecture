import type { Sql } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { plannerPrivacy } from '../events/privacy.js';

const ulid = (tag: string) => `01JTESTPN${tag}`.padEnd(26, '0');
const USER = ulid('P1');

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

describe('plannerPrivacy (unit)', () => {
  it('reads and deletes only the given user, never with select *', async () => {
    const { tx, calls } = recorder(() => [{ n: 0 }]);
    await plannerPrivacy.export(tx, USER);
    await plannerPrivacy.erase(tx, USER);
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/where (\w\.)?user_id = \$1/);
      expect(c.text).not.toMatch(/select \*/);
    }
  });

  it('erases every planner store and reports per-store counts', async () => {
    const { deletedCounts } = await plannerPrivacy.erase(recorder(() => [{ n: 1 }]).tx, USER);
    expect(Object.keys(deletedCounts).sort()).toEqual(
      ['habit_days', 'ical_tokens', 'idempotency_keys', 'items', 'reminder_pauses', 'reminders', 'streaks'],
    );
  });

  it('exports empty classes for a user with no planner rows', async () => {
    expect(await plannerPrivacy.export(recorder().tx, USER)).toEqual({ module: 'planner', items: [], habitDays: [], streak: null, icalFeeds: [] });
  });

  it('propagates a database failure so the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(plannerPrivacy.erase(tx, USER)).rejects.toThrow('db down');
    await expect(plannerPrivacy.export(tx, USER)).rejects.toThrow('db down');
  });
});

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];

// Planner tables with user rows that the export leaves out, and why. A new user table must be exported or listed here.
const NOT_EXPORTED: Record<string, string> = {
  reminder_pauses: 'operational flag of an erasure request: until the erasure, or 35 days after its cancellation',
  idempotency_keys: 'replay cache of API responses, expires after 24 h',
};
const EXPORTED_AS: Record<string, string> = { items: 'items', reminders: 'items', habit_days: 'habitDays', streaks: 'streak', ical_tokens: 'icalFeeds' };

describe.skipIf(url === undefined)('plannerPrivacy against Postgres as qm_planner', () => {
  const seed = async (client: pg.Client, user: string, n: string) => {
    const item = ulid(`T${n}`);
    await client.query(`insert into planner.items (item_id, user_id, type, title, due_at) values ($1, $2, 'task', 'Synthetic item', now() + interval '1 day')`, [item, user]);
    await client.query(`insert into planner.reminders (reminder_id, item_id, user_id, offset_min, channels, due_at)
      values ($1, $2, $3, 60, array['inapp'], now() + interval '23 hours')`, [ulid(`R${n}`), item, user]);
    await client.query(`insert into planner.habit_days (user_id, day) values ($1, current_date)`, [user]);
    await client.query(`insert into planner.streaks (user_id, current_days, longest_days, last_active_day) values ($1, 1, 1, current_date)`, [user]);
    await client.query(`insert into planner.ical_tokens (token_id, user_id, token_sha256) values ($1, $2, sha256(convert_to($2, 'utf8')))`, [ulid(`K${n}`), user]);
    await client.query(`insert into planner.reminder_pauses (user_id, erasure_request_id) values ($1, 'req-' || $2)`, [user, n]);
    await client.query(`insert into planner.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at)
      values ($1 || '#k', $1, 'completed', repeat('a', 64), now() + interval '1 day')`, [user]);
  };
  const userTables = async (client: pg.Client) =>
    (await client.query<{ t: string }>(`select table_name as t from information_schema.columns
      where table_schema = 'planner' and column_name = 'user_id' and table_name not in ('outbox', 'tombstones', 'processed_events')`)).rows.map((r) => r.t);
  const countFor = async (client: pg.Client, table: string, user: string) =>
    (await client.query<{ n: number }>(`select count(*)::int as n from planner.${table} where user_id = $1`, [user])).rows[0]?.n;

  it('exports every row class, then erases until no planner table names the user, idempotently', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const other = ulid('P2');
    const tx: Sql = { query: async (text, values) => client.query(text, values as unknown[]) as never };
    try {
      await client.query('begin');
      await seed(client, USER, '1');
      await seed(client, other, '2');
      const tables = await userTables(client);
      await client.query('set local role qm_planner');
      await client.query("select set_config('qm.actor', 'system', true)");

      const exported = await plannerPrivacy.export(tx, USER);
      for (const t of tables) {
        if (t in NOT_EXPORTED) continue;
        const key = EXPORTED_AS[t];
        expect(key, `planner.${t} is neither exported nor listed in NOT_EXPORTED`).toBeDefined();
        const value = exported[key as string];
        expect(Array.isArray(value) ? value.length : value, t).toBeTruthy();
      }
      const items = exported['items'] as { reminders: unknown[] }[];
      expect(items).toHaveLength(1);
      expect(items[0]?.reminders).toHaveLength(1);
      expect(JSON.stringify(exported)).not.toContain('token_sha256');

      const first = await plannerPrivacy.erase(tx, USER);
      expect(first.deletedCounts).toEqual({
        reminders: 1, items: 1, habit_days: 1, streaks: 1, ical_tokens: 1, reminder_pauses: 1, idempotency_keys: 1,
      });
      const second = await plannerPrivacy.erase(tx, USER);
      expect(Object.values(second.deletedCounts).every((n) => n === 0)).toBe(true);

      await client.query('reset role');
      for (const t of tables) {
        expect(await countFor(client, t, USER), t).toBe(0);
        expect(await countFor(client, t, other), `${t} of another user`).toBe(1);
      }
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });

  it('the retention purge drops completed items after 12 months, revoked feeds after 30 days and all of a tombstoned user', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const kept = ulid('P3');
    const gone = ulid('P4');
    try {
      await client.query('begin');
      await seed(client, kept, '3');
      await seed(client, gone, '4');
      await client.query(`insert into planner.items (item_id, user_id, type, title, due_at, completed_at) values
        ($1, $3, 'task', 'Old done', now() - interval '14 months', now() - interval '13 months'),
        ($2, $3, 'task', 'Recent done', now() - interval '2 months', now() - interval '11 months')`, [ulid('T5'), ulid('T6'), kept]);
      await client.query(`insert into planner.ical_tokens (token_id, user_id, token_sha256, revoked_at)
        values ($1, $2, sha256(convert_to('old-' || $2, 'utf8')), now() - interval '31 days')`, [ulid('K5'), kept]);
      const cancelled = [ulid('P5'), ulid('P6')];
      await client.query(`insert into planner.reminder_pauses (user_id, erasure_request_id, cancelled, updated_at) values
        ($1, 'req-5', true, now() - interval '34 days'), ($2, 'req-6', true, now() - interval '36 days')`, cancelled);
      await client.query('insert into planner.tombstones (user_id) values ($1)', [gone]);
      await client.query('select planner.purge_retention()');

      const ids = async (table: string, column: string) =>
        (await client.query<{ id: string }>(`select ${column} as id from planner.${table} where user_id = $1 order by 1`, [kept])).rows.map((r) => r.id);
      expect(await ids('items', 'item_id')).toEqual([ulid('T3'), ulid('T6')].sort());
      expect(await ids('ical_tokens', 'token_id')).toEqual([ulid('K3')]);
      expect(await countFor(client, 'reminder_pauses', kept)).toBe(1);
      expect(await Promise.all(cancelled.map((user) => countFor(client, 'reminder_pauses', user)))).toEqual([1, 0]);
      for (const t of await userTables(client)) {
        if (t !== 'idempotency_keys') expect(await countFor(client, t, gone), t).toBe(0);
      }
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});
