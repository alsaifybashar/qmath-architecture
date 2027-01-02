import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import { gamificationEventHandlers } from './handlers.js';
import type { CityEngine, CityOutcome } from './handlers.js';

const USER = eventFixtures['user.created'].data.userId;

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text: text.replace(/\s+/g, ' '), values });
      return { rows: respond(text) as R[] };
    },
  };
  const outbox = () => calls.filter((c) => c.text.includes('"gamification".outbox')).map((c) => c.values[2]);
  const envelope = (detailType: string) => JSON.parse(calls.find((c) => c.values[2] === detailType)?.values[3] as string);
  return { tx, calls, outbox, envelope };
}

function consumed<K extends keyof typeof eventFixtures>(detailType: K): ConsumedEvent<K> {
  const f = eventFixtures[detailType];
  return { detailType, source: 'qmath.test', meta: f.meta, data: f.data } as unknown as ConsumedEvent<K>;
}

const ctx = (tx: Sql, over: Partial<HandlerContext> = {}): HandlerContext => ({ tx, replayName: null, sideEffects: true, ...over });

async function run<K extends keyof typeof eventFixtures>(
  detailType: K,
  tx: Sql,
  opts: { engine?: CityEngine; ctx?: Partial<HandlerContext>; write?: (key: string, body: string) => Promise<void> } = {},
) {
  const engine = opts.engine ?? { apply: async () => ({ unlocked: [] }) };
  const handler = gamificationEventHandlers({ engine, writeExportPart: opts.write ?? (async () => undefined) })[detailType];
  if (!handler) throw new Error(`no handler for ${detailType}`);
  await handler(consumed(detailType) as never, ctx(tx, opts.ctx));
}

const STUDY = ['lesson.completed', 'exercise.attempted', 'exam.graded', 'planner.item.completed', 'study.streak.updated', 'profile.mastery.updated'] as const;

describe('handles exactly the detail-types on gamification_events (events.md §3)', () => {
  it('registers them all and nothing else', () => {
    expect(Object.keys(gamificationEventHandlers({ engine: { apply: async () => ({ unlocked: [] }) }, writeExportPart: async () => undefined })).sort()).toEqual(
      ['config.deployed', 'user.created', 'user.deleted', 'user.export.requested', ...STUDY].sort(),
    );
  });
});

describe('study events', () => {
  const outcome: CityOutcome = {
    unlocked: [{ userId: USER, achievementId: '01JG0A0000000000000000ACH1', category: 'LESSONS', unlockedAt: '2026-12-13T10:00:00Z', pointsAwarded: 10 }],
    levelChanged: { userId: USER, previousLevel: 1, level: 2 },
  };

  it.each(STUDY)('%s goes to the engine with its eventId, and the unlocks and level change go to the outbox in the same transaction', async (detailType) => {
    const seen: string[] = [];
    const { tx, outbox, envelope } = recorder();
    await run(detailType, tx, { engine: { apply: async (_tx, event) => (seen.push(event.meta.eventId), outcome) } });
    expect(seen).toEqual([eventFixtures[detailType].meta.eventId]);
    expect(outbox()).toEqual(['achievement.unlocked', 'city.level.changed']);
    expect(envelope('city.level.changed').data).toEqual(outcome.levelChanged);
    expect(envelope('achievement.unlocked').meta.causationId).toBe(eventFixtures[detailType].meta.eventId);
  });

  it.each(STUDY)('a replayed %s still goes to the engine but emits no unlock or level change', async (detailType) => {
    const seen: string[] = [];
    const { tx, outbox } = recorder();
    await run(detailType, tx, { engine: { apply: async (_tx, event) => (seen.push(event.meta.eventId), outcome) }, ctx: { replayName: 'rb07', sideEffects: false } });
    expect(seen).toEqual([eventFixtures[detailType].meta.eventId]);
    expect(outbox()).toEqual([]);
  });

  it('emits nothing when the event changed nothing (a redelivery the ledger already holds)', async () => {
    const { tx, outbox } = recorder();
    await run('exercise.attempted', tx);
    expect(outbox()).toEqual([]);
  });

  it('an engine failure propagates, so the message is retried and later dead-lettered', async () => {
    const { tx, outbox } = recorder();
    await expect(run('exam.graded', tx, { engine: { apply: () => Promise.reject(new Error('gamification engine is not wired')) } })).rejects.toThrow(/not wired/);
    expect(outbox()).toEqual([]);
  });
});

describe('projections', () => {
  it('user.created seeds the city once', async () => {
    const { tx, calls } = recorder();
    await run('user.created', tx);
    expect(calls[0]?.text).toContain('insert into gamification.cities (user_id) values ($1) on conflict (user_id) do nothing');
    expect(calls[0]?.values).toEqual([USER]);
  });

  it('config.deployed updates the module maintenance copy', async () => {
    const { tx, calls } = recorder();
    await run('config.deployed', tx);
    expect(calls.some((c) => c.text.includes('"gamification".maintenance_state'))).toBe(true);
  });
});

describe('GDPR', () => {
  it('user.deleted erases placements before the city, achievements, the ledger and idempotency keys, then reports the counts', async () => {
    const { tx, calls, outbox, envelope } = recorder((text) => (text.includes('count(*)') ? [{ n: 3 }] : []));
    await run('user.deleted', tx);
    const deletes = calls.filter((c) => c.text.includes('delete from gamification.')).map((c) => /gamification\.(\w+)/.exec(c.text)?.[1]);
    expect(deletes).toEqual(['placements', 'cities', 'achievements', 'ledger', 'islands', 'focus_sessions', 'goals', 'presence', 'campus_sharing']);
    expect(calls.some((c) => c.text.includes('tombstones'))).toBe(true);
    expect(outbox()).toEqual(['gdpr.erasure.completed']);
    expect(envelope('gdpr.erasure.completed').data).toMatchObject({ module: 'gamification', userId: USER, deletedCounts: { placements: 3, ledger: 3 } });
  });

  it('user.export.requested writes the gamification part and reports it; a replay writes nothing', async () => {
    const written: string[] = [];
    const write = async (key: string) => void written.push(key);
    const { tx, outbox } = recorder();
    await run('user.export.requested', tx, { write });
    expect(written).toEqual(['staging/exp_01JF9A0002/gamification.json']);
    expect(outbox()).toEqual(['gdpr.export.part.ready']);
    const replay = recorder();
    await run('user.export.requested', replay.tx, { write, ctx: { replayName: 'rb07', sideEffects: false } });
    expect(replay.calls).toHaveLength(0);
    expect(written).toHaveLength(1);
  });
});
