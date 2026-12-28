import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import { adaptiveEventHandlers } from './handlers.js';
import type { Learner } from './handlers.js';

const USER = eventFixtures['user.created'].data.userId;
const COURSE = '01JF9A0000000000000000000C';
const ITEM = '01JF9A0000000000000000000E';
const TOPIC = '01JF9A00000000000000000T01';
const LINKS = new Map([[TOPIC, ['01JF9A00000000000000000T00']]]);
const NOW = Date.UTC(2026, 11, 13, 10);

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text: text.replace(/\s+/g, ' '), values });
      return { rows: respond(text) as R[] };
    },
  };
  const outbox = () => calls.filter((c) => c.text.includes('"adaptive".outbox')).map((c) => c.values[2]);
  return { tx, calls, outbox };
}

const mastery = { userId: USER, courseId: COURSE, topics: [{ topicId: TOPIC, mastery: 0.42, delta: 0.12 }] };
const top = { userId: USER, recommendationId: '01JF9A0000000000000000000R', nextItem: { type: 'exercise', id: ITEM }, reasonCode: 'WEAK_TOPIC' };

function fakeLearner(over: Partial<Learner> = {}) {
  const seen: string[] = [];
  const learner: Learner = {
    applyExerciseAttempt: async (_tx, _d, at) => (seen.push(`exercise@${at}`), mastery),
    applyExamGraded: async (_tx, _d, at) => (seen.push(`exam@${at}`), mastery),
    applyLessonCompleted: async () => void seen.push('lesson'),
    applyStreak: async () => void seen.push('streak'),
    refreshRecommendations: async (_tx, userId, now, links) => (seen.push(`refresh:${userId}@${now}${links === LINKS ? '' : ' without links'}`), top),
    ...over,
  };
  return { learner, seen };
}

function consumed<K extends keyof typeof eventFixtures>(detailType: K, data?: object): ConsumedEvent<K> {
  const f = eventFixtures[detailType];
  return { detailType, source: 'qmath.test', meta: f.meta, data: { ...f.data, ...data } } as unknown as ConsumedEvent<K>;
}

const ctx = (tx: Sql, over: Partial<HandlerContext> = {}): HandlerContext => ({ tx, replayName: null, sideEffects: true, ...over });

async function run<K extends keyof typeof eventFixtures>(
  detailType: K,
  tx: Sql,
  opts: { learner?: Learner; data?: object; ctx?: Partial<HandlerContext>; write?: (key: string, body: string) => Promise<void> } = {},
) {
  const handler = adaptiveEventHandlers({ learner: opts.learner ?? fakeLearner().learner, writeExportPart: opts.write ?? (async () => undefined), topicLinks: async () => LINKS, now: () => NOW })[detailType];
  if (!handler) throw new Error(`no handler for ${detailType}`);
  await handler(consumed(detailType, opts.data) as never, ctx(tx, opts.ctx));
}

describe('handles exactly the detail-types on adaptive_events (events.md §3)', () => {
  it('registers them all and nothing else', () => {
    expect(Object.keys(adaptiveEventHandlers({ learner: fakeLearner().learner, writeExportPart: async () => undefined, topicLinks: async () => LINKS })).sort()).toEqual([
      'achievement.unlocked',
      'config.deployed',
      'content.published',
      'content.unpublished',
      'exam.graded',
      'exercise.attempted',
      'lesson.completed',
      'study.streak.updated',
      'subscription.changed',
      'tutor.question.answered',
      'user.created',
      'user.deleted',
      'user.export.requested',
    ]);
  });
});

describe('learning events', () => {
  it('exercise.attempted applies the attempt at the event time, then emits the mastery change and the new top recommendation in the same transaction', async () => {
    const { learner, seen } = fakeLearner();
    const { tx, calls, outbox } = recorder();
    await run('exercise.attempted', tx, { learner });
    const at = eventFixtures['exercise.attempted'].meta.occurredAt;
    expect(seen).toEqual([`exercise@${at}`, `refresh:${USER}@${NOW}`]);
    expect(outbox()).toEqual(['profile.mastery.updated', 'recommendation.updated']);
    const envelope = JSON.parse(calls.find((c) => c.values[2] === 'profile.mastery.updated')?.values[3] as string);
    expect(envelope.data).toEqual(mastery);
    expect(envelope.meta.causationId).toBe(eventFixtures['exercise.attempted'].meta.eventId);
  });

  it('exam.graded emits nothing when the engine reports no change and the top recommendation stayed', async () => {
    const { learner } = fakeLearner({ applyExamGraded: async () => undefined, refreshRecommendations: async () => undefined });
    const { tx, outbox } = recorder();
    await run('exam.graded', tx, { learner });
    expect(outbox()).toEqual([]);
  });

  it('a replay still applies state and the mastery change but sends no recommendation nudge', async () => {
    const { learner, seen } = fakeLearner();
    const { tx, outbox } = recorder();
    await run('lesson.completed', tx, { learner, ctx: { replayName: 'rb07', sideEffects: false } });
    expect(seen[0]).toBe('lesson');
    expect(outbox()).toEqual([]);
  });

  it('study.streak.updated goes to the engine', async () => {
    const { learner, seen } = fakeLearner();
    await run('study.streak.updated', recorder().tx, { learner });
    expect(seen).toEqual(['streak']);
  });

  it('an engine failure propagates, so the message is retried and later dead-lettered', async () => {
    const { learner } = fakeLearner({ applyExerciseAttempt: () => Promise.reject(new Error('adaptive engine is not wired')) });
    const { tx, outbox } = recorder();
    await expect(run('exercise.attempted', tx, { learner })).rejects.toThrow(/not wired/);
    expect(outbox()).toEqual([]);
  });

  it('tutor.question.answered and achievement.unlocked write nothing', async () => {
    const { tx, calls } = recorder();
    await run('tutor.question.answered', tx);
    await run('achievement.unlocked', tx);
    expect(calls).toHaveLength(0);
  });
});

describe('projections', () => {
  it('user.created opens the dashboard row once', async () => {
    const { tx, calls } = recorder();
    await run('user.created', tx);
    expect(calls[0]?.text).toContain('adaptive.dashboard_summary (user_id) values ($1) on conflict (user_id) do nothing');
    expect(calls[0]?.values).toEqual([USER]);
  });

  it('content.published keeps the latest publish of an item and only ULID topics', async () => {
    const { tx, calls } = recorder();
    await run('content.published', tx, { data: { itemId: ITEM, courseId: COURSE, itemType: 'exercise', topicIds: [TOPIC, 'top_limits'] } });
    expect(calls[0]?.text).toContain('where t.source_event_at < excluded.source_event_at');
    expect(calls[0]?.values).toEqual([ITEM, 'exercise', COURSE, [TOPIC], eventFixtures['content.published'].data.version, eventFixtures['content.published'].meta.occurredAt, null]);
    const hard = recorder();
    await run('content.published', hard.tx, { data: { itemId: ITEM, courseId: COURSE, itemType: 'exercise', topicIds: [TOPIC], difficulty: 'hard' } });
    expect(hard.calls[0]?.values?.at(-1)).toBe('hard');
  });

  it('content.unpublished marks the item at the event time, and retries while its publish has not arrived', async () => {
    const { tx, calls } = recorder(() => [{ known: true }]);
    await run('content.unpublished', tx, { data: { itemId: ITEM } });
    expect(calls[0]?.values).toEqual([ITEM, eventFixtures['content.unpublished'].meta.occurredAt]);
    await expect(run('content.unpublished', recorder(() => [{ known: false }]).tx, { data: { itemId: ITEM } })).rejects.toThrow(/not in the topic graph yet/);
    const skipped = recorder();
    await run('content.unpublished', skipped.tx);
    expect(skipped.calls).toHaveLength(0);
  });

  it('content.published skips an item whose IDs the topic graph cannot store', async () => {
    const { tx, calls } = recorder();
    await run('content.published', tx);
    expect(calls).toHaveLength(0);
  });

  it('subscription.changed keeps the tier copy, guarded by Stripe event time', async () => {
    const { tx, calls } = recorder();
    await run('subscription.changed', tx);
    const d = eventFixtures['subscription.changed'].data;
    expect(calls[0]?.text).toContain('where p.source_event_at < excluded.source_event_at');
    expect(calls[0]?.values).toEqual([d.userId, d.tier, d.status, d.stripeEventCreated]);
  });

  it('config.deployed updates the module maintenance copy', async () => {
    const { tx, calls } = recorder();
    await run('config.deployed', tx);
    expect(calls.some((c) => c.text.includes('"adaptive".maintenance_state'))).toBe(true);
  });
});

describe('GDPR', () => {
  it('user.deleted erases every adaptive table, the outbox rows and idempotency keys, tombstones, then reports the counts', async () => {
    const { tx, calls, outbox } = recorder((text) => (text.includes('count(*)') ? [{ n: 2 }] : []));
    await run('user.deleted', tx);
    for (const t of ['mastery', 'exam_summaries', 'habits', 'recommendations', 'dashboard_summary', 'tier_projection']) {
      expect(calls.some((c) => c.text.includes(`delete from adaptive.${t} where user_id = $1`))).toBe(true);
    }
    expect(calls.some((c) => c.text.includes('tombstones'))).toBe(true);
    expect(outbox()).toEqual(['gdpr.erasure.completed']);
    const envelope = JSON.parse(calls.find((c) => c.values[2] === 'gdpr.erasure.completed')?.values[3] as string);
    expect(envelope.data).toMatchObject({ module: 'adaptive', userId: USER, deletedCounts: { mastery: 2, recommendations: 2 } });
  });

  it('user.export.requested writes the adaptive part and reports it; a replay writes nothing', async () => {
    const written: string[] = [];
    const write = async (key: string) => void written.push(key);
    const { tx, outbox } = recorder();
    await run('user.export.requested', tx, { write });
    expect(written).toEqual(['staging/exp_01JF9A0002/adaptive.json']);
    expect(outbox()).toEqual(['gdpr.export.part.ready']);
    const replay = recorder();
    await run('user.export.requested', replay.tx, { write, ctx: { replayName: 'rb07', sideEffects: false } });
    expect(replay.calls).toHaveLength(0);
    expect(written).toHaveLength(1);
  });
});
