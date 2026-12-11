import { eventFixtures } from '@qmath/contracts/events';
import { ulid } from '@qmath/server';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainQueue, type EventHandlers } from '../src/drain.js';
import { buildEnvelope, writeOutbox } from '../src/outbox.js';
import { eraseEventTraces } from '../src/privacy.js';
import { replayOutbox } from '../src/replay.js';
import type { Database, Sql } from '../src/sql.js';

// Runs against a local Supabase database (`pnpm run db:start`), e.g.
// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
const url = process.env['QMATH_TEST_DATABASE_URL'];

function asRole(pool: pg.Pool, role: string): Database {
  const transaction = async <T>(fn: (tx: Sql) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(`set local role ${role}`);
      const result = await fn({ query: async (text, values) => client.query(text, values as unknown[]) });
      await client.query('commit');
      return result;
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  };
  return { transaction, query: (text, values) => transaction((tx) => tx.query(text, values)) };
}

describe.skipIf(url === undefined)('event backbone against Postgres', () => {
  let pool: pg.Pool;
  let exams: Database;
  let analytics: Database;
  const user = ulid();
  const eventIds: string[] = [];
  const handled: string[] = [];
  const handlers: EventHandlers = { 'exam.graded': async (e) => void handled.push(e.meta.eventId) };

  async function publish(): Promise<string> {
    const env = buildEnvelope('exams', 'exam.graded', { ...structuredClone(eventFixtures['exam.graded'].data), userId: user }, {
      correlationId: ulid(),
    });
    const id = await exams.transaction((tx) => writeOutbox(tx, 'exams', env));
    eventIds.push(id);
    await pool.query('select platform.dispatch_outbox()');
    return id;
  }

  async function depth(queue: string): Promise<number> {
    const { rows } = await pool.query(`select count(*)::int as n from pgmq.q_${queue} where message -> 'meta' ->> 'eventId' = any ($1)`, [eventIds]);
    return rows[0].n as number;
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url, max: 2 });
    // Module migrations call this; it is idempotent, so running it on a dev database is harmless.
    for (const m of ['exams', 'analytics', 'tutor']) await pool.query('select platform.enable_events($1)', [m]);
    exams = asRole(pool, 'qm_exams');
    analytics = asRole(pool, 'qm_analytics');
  });

  afterAll(async () => {
    const { rows } = await pool.query<{ queue_name: string }>('select queue_name from pgmq.list_queues()');
    for (const { queue_name } of rows) {
      await pool.query(`delete from pgmq.q_${queue_name} where message -> 'meta' ->> 'eventId' = any ($1)`, [eventIds]);
    }
    await pool.query(`delete from exams.outbox where event_id = any ($1)`, [eventIds]);
    await pool.query(`delete from analytics.outbox where event_id = any ($1)`, [eventIds]);
    await pool.query(`delete from analytics.processed_events where event_id = any ($1)`, [eventIds]);
    await pool.query(`delete from analytics.tombstones where user_id = $1`, [user]);
    await pool.end();
  });

  it('delivers an outbox row to the consumer exactly once per event id, even when redelivered by a replay', async () => {
    const id = await publish();
    expect(await depth('analytics_events')).toBe(1);
    expect(await drainQueue({ db: analytics, module: 'analytics', handlers })).toMatchObject({ handled: 1 });
    expect(handled).toEqual([id]);

    const from = new Date(Date.now() - 60_000);
    expect(await replayOutbox(pool, { module: 'exams', queues: ['analytics_events'], from, to: new Date(Date.now() + 60_000), name: 'it-replay' })).toBeGreaterThanOrEqual(1);
    const again = await drainQueue({ db: analytics, module: 'analytics', handlers });
    expect(again.duplicate).toBeGreaterThanOrEqual(1);
    expect(handled).toEqual([id]);
  });

  it('rejects a forged source in the database even if the writer is bypassed', async () => {
    const env = buildEnvelope('exams', 'exam.graded', { ...structuredClone(eventFixtures['exam.graded'].data), userId: user }, { correlationId: ulid() });
    await expect(
      asRole(pool, 'qm_tutor').transaction((tx) =>
        tx.query(`insert into tutor.outbox (event_id, source, detail_type, envelope) values ($1, 'qmath.tutor', 'exam.graded', $2::jsonb)`, [
          env.meta.eventId,
          JSON.stringify({ ...env, source: 'qmath.tutor' }),
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('retries a failing handler and dead-letters the message after five reads', async () => {
    await publish();
    const failing: EventHandlers = {
      'exam.graded': async () => {
        throw new Error('boom');
      },
    };
    for (let i = 0; i < 5; i += 1) {
      expect(await drainQueue({ db: analytics, module: 'analytics', handlers: failing, visibilitySec: 0 })).toMatchObject({ failed: 1 });
    }
    expect(await drainQueue({ db: analytics, module: 'analytics', handlers: failing, visibilitySec: 0 })).toMatchObject({ read: 0 });
    expect(await depth('analytics_events')).toBe(0);
    expect(await depth('analytics_events_dlq')).toBe(1);
  });

  it('keeps a completion event written after the erasure in the same transaction', async () => {
    const done = buildEnvelope(
      'analytics',
      'gdpr.erasure.completed',
      { ...structuredClone(eventFixtures['gdpr.erasure.completed'].data), userId: user, module: 'analytics' },
      { correlationId: ulid() },
    );
    eventIds.push(done.meta.eventId);
    await analytics.transaction(async (tx) => {
      await eraseEventTraces(tx, 'analytics', user);
      await writeOutbox(tx, 'analytics', done);
    });
    const { rows } = await pool.query('select count(*)::int as n from analytics.outbox where event_id = $1', [done.meta.eventId]);
    expect(rows[0].n).toBe(1);
  });

  it('drops events for a user once the consumer has erased them', async () => {
    await analytics.transaction((tx) => eraseEventTraces(tx, 'analytics', user));
    await publish();
    const before = handled.length;
    expect(await drainQueue({ db: analytics, module: 'analytics', handlers })).toMatchObject({ tombstoned: 1 });
    expect(handled).toHaveLength(before);
  });
});
