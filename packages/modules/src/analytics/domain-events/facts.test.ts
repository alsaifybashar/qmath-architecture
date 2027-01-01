import { MODULE_EVENT_MATRIX, eventFixtures } from '@qmath/contracts/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { factProps, learningFactHandlers } from './facts.js';
import type { LEARNING_EVENTS } from './facts.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';
const PSEUDO = '6f1c1e9a-3c2b-4a7e-9d51-0b0c1d2e3f40';
const COURSE = '01JF9A00000000000000000003';

function recorder(consent: { analytics: boolean } | null, fail?: RegExp) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      if (fail?.test(text)) throw new Error('db down');
      if (text.includes('analytics.consent')) {
        return { rows: [{ analytics: consent?.analytics ?? null, device_signals: false, tombstoned: false }] as R[] };
      }
      if (text.includes('select pseudo_id')) return { rows: [{ pseudo_id: PSEUDO }] as R[] };
      if (text.includes('events_raw')) return { rows: [{}] as R[] };
      return { rows: [] };
    },
  };
  return { tx, calls };
}

function consumed<K extends (typeof LEARNING_EVENTS)[number]>(detailType: K, data: object = {}): ConsumedEvent<K> {
  const f = eventFixtures[detailType];
  return { detailType, source: 'qmath.test', meta: f.meta, data: { ...f.data, ...data } } as unknown as ConsumedEvent<K>;
}
const ctx = (tx: Sql): HandlerContext => ({ tx, replayName: null, sideEffects: true });
const run = <K extends (typeof LEARNING_EVENTS)[number]>(e: ConsumedEvent<K>, tx: Sql) =>
  (learningFactHandlers()[e.detailType] as (e: ConsumedEvent<K>, c: HandlerContext) => Promise<void>)(e, ctx(tx));

describe('learningFactHandlers', () => {
  it('handles every learning event analytics consumes and nothing else', () => {
    const privacy = ['user.consent.changed', 'user.deleted', 'user.export.requested', 'config.deployed'];
    const learning = MODULE_EVENT_MATRIX.analytics.consumes.filter((t) => !privacy.includes(t));
    expect(Object.keys(learningFactHandlers()).sort()).toEqual([...learning].sort());
  });

  it('consumes learning events without reading consent or storing data while tracking is paused', async () => {
    const { tx, calls } = recorder({ analytics: true });
    await learningFactHandlers(true)['lesson.completed']?.(consumed('lesson.completed'), ctx(tx));
    expect(calls).toEqual([]);
  });

  it('stores a consented event under the pseudonym, keyed by meta.eventId, without the user ID', async () => {
    const { tx, calls } = recorder({ analytics: true });
    const event = consumed('lesson.completed', { courseId: COURSE });
    await run(event, tx);
    const insert = calls.find((c) => c.text.includes('insert into analytics.events_raw'));
    expect(insert?.values.slice(0, 2)).toEqual([PSEUDO, 'b2c']);
    const [row] = JSON.parse(insert?.values[2] as string);
    expect(row).toMatchObject({
      event_id: event.meta.eventId,
      category: 'learning',
      name: 'lesson.completed',
      course_id: COURSE,
      lesson_id: null,
      occurred_at: event.meta.occurredAt,
    });
    expect(row.props.lessonId).toBe('les_01JF9A0003');
    expect(JSON.stringify(row)).not.toContain(USER);
  });

  it.each([null, { analytics: false }])('drops the event without analytics consent (%o) and creates no pseudonym', async (consent) => {
    const { tx, calls } = recorder(consent);
    await run(consumed('exam.graded'), tx);
    expect(calls).toHaveLength(1);
  });

  it('throws on a database failure, so drainQueue rolls back and retries the message', async () => {
    const { tx } = recorder({ analytics: true }, /events_raw/);
    await expect(run(consumed('exercise.attempted'), tx)).rejects.toThrow('db down');
  });
});

describe('factProps', () => {
  it('keeps allowed fields only: no userId and no row IDs that link back to the user', () => {
    const props = factProps({ ...eventFixtures['tutor.question.answered'].data, attemptId: 'att_1', extra: 'x' });
    for (const key of ['userId', 'conversationId', 'messageId', 'contextId', 'attemptId', 'extra']) expect(props).not.toHaveProperty(key);
    expect(props).toMatchObject({ route: 'R1', topicIds: ['top_fractions', 'top_ratios'] });
  });

  it('keeps only scalars when the lists would break the size check', () => {
    const topics = Array.from({ length: 50 }, (_, i) => ({ topicId: `top_${'x'.repeat(100)}_${i}`, score: 1, max: 2 }));
    expect(factProps({ userId: USER, score: 3, final: true, perTopic: topics })).toEqual({ score: 3, final: true });
  });
});
