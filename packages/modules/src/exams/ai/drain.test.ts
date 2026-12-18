import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import type { ExamArtifacts } from './artifacts.js';
import { drainAiRequests } from './drain.js';

const USER = '01JF9A00000000000000000001';
const ATTEMPT = '01JF9A00000000000000000002';
const Q1 = '01JF9A00000000000000000003';
const Q2 = '01JF9A00000000000000000004';
const exam = { attemptId: ATTEMPT, userId: USER, kind: 'exam', correlationId: 'corr-1' };
const items = [
  { question_id: Q1, question_version: 2, max_score: '3', answer: 'Because.' },
  { question_id: Q2, question_version: 1, max_score: '2', answer: 'Odd.' },
];

function store(fail?: (key: string) => boolean, available = true) {
  const files = new Map<string, string>();
  const erased: string[] = [];
  const artifacts: ExamArtifacts = {
    available: () => available,
    erase: async (userId) => (erased.push(userId), 0),
    get: async () => '{}',
    put: async (key, body) => {
      if (fail?.(key)) throw Object.assign(new Error('storage down'), { name: 'TimeoutError' });
      files.set(key, body);
    },
  };
  return { artifacts, files, erased };
}

function setup(opts: { messages?: unknown[]; waiting?: object[][]; tombstoned?: boolean } = {}) {
  let reads = 0;
  const waiting = [...(opts.waiting ?? [items, items])];
  const { db, calls } = fakeDb((text) => {
    if (text.includes('read_events')) return reads++ > 0 ? [] : (opts.messages ?? [exam]).map((message, i) => ({ msg_id: String(i + 1), message }));
    if (text.includes("status = 'GRADING_AI'") && text.includes('not exists')) return waiting.shift() ?? [];
    if (text.includes('from exams.tombstones where user_id')) return opts.tombstoned ? [{}] : [];
    return [];
  });
  return { db, calls };
}

const find = (calls: { text: string; values: readonly unknown[] }[], fragment: string) => calls.filter((c) => c.text.includes(fragment));
const outbox = (calls: { text: string; values: readonly unknown[] }[]) =>
  find(calls, '.outbox (event_id').map((c) => JSON.parse(String(c.values[3])) as { 'detail-type': string; meta: { correlationId: string }; data: Record<string, unknown> });

describe('drainAiRequests', () => {
  it('stores each waiting answer, then emits ai.grading.requested and archives in one transaction, as the module', async () => {
    const { db, calls } = setup();
    const { artifacts, files } = store();
    expect(await drainAiRequests({ db, artifacts })).toEqual({ read: 1, requested: 1, stale: 0, 'dead-lettered': 0, failed: 0 });
    expect([...files]).toEqual([[`${USER}/${ATTEMPT}/${Q1}.json`, '"Because."'], [`${USER}/${ATTEMPT}/${Q2}.json`, '"Odd."']]);
    expect(find(calls, 'exams.read_events')[0]?.values).toEqual([10, 60, 5, 'exams_ai_requests']);
    expect(outbox(calls)).toMatchObject([{
      'detail-type': 'ai.grading.requested',
      meta: { correlationId: 'corr-1' },
      data: { kind: 'exam', attemptId: ATTEMPT, userId: USER, items: [{ questionId: Q1, maxScore: 3 }, { questionId: Q2, maxScore: 2 }] },
    }]);
    expect(find(calls, 'pgmq.archive')[0]?.values).toEqual(['exams_ai_requests', '1']);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
  });

  it('requests only the items the message names, with what the code check found (ADR-0047)', async () => {
    const { db, calls } = setup({ messages: [{ ...exam, questionIds: [Q1], symbolicFinalCorrect: false }], waiting: [[items[0] as object], [items[0] as object]] });
    expect(await drainAiRequests({ db, artifacts: store().artifacts })).toMatchObject({ requested: 1 });
    expect(find(calls, "status = 'GRADING_AI'")[0]?.values).toEqual([ATTEMPT, USER, [Q1]]);
    expect(outbox(calls)[0]?.data['items']).toMatchObject([{ questionId: Q1, symbolicFinalCorrect: false }]);
    // An exercise has one item; a message without questionIds requests every waiting item.
    const exercise = setup({ messages: [{ ...exam, kind: 'exercise' }] });
    await drainAiRequests({ db: exercise.db, artifacts: store().artifacts });
    expect(find(exercise.calls, "status = 'GRADING_AI'")[0]?.values).toEqual([ATTEMPT, USER]);
  });

  it('leaves the message for a retry when a Storage write fails: no event, no archive, and a retry rewrites the same keys', async () => {
    const { db, calls } = setup();
    const log: unknown[] = [];
    expect(await drainAiRequests({ db, artifacts: store((key) => key.includes(Q2)).artifacts, log: (e) => log.push(e) })).toMatchObject({ failed: 1 });
    expect(outbox(calls)).toEqual([]);
    expect(find(calls, 'pgmq.archive')).toEqual([]);
    expect(log).toEqual([{ msgId: '1', outcome: 'failed', errorName: 'TimeoutError' }]);

    const retry = setup();
    const { artifacts, files } = store();
    expect(await drainAiRequests({ db: retry.db, artifacts })).toMatchObject({ requested: 1 });
    expect(files.size).toBe(2);
  });

  it('archives without Storage work or an event when nothing waits, and erases nothing for a live student', async () => {
    const { db, calls } = setup({ waiting: [[]] });
    const { artifacts, files, erased } = store();
    expect(await drainAiRequests({ db, artifacts })).toMatchObject({ stale: 1 });
    expect(files.size).toBe(0);
    expect(erased).toEqual([]);
    expect(outbox(calls)).toEqual([]);
    expect(find(calls, 'pgmq.archive')).toHaveLength(1);
    expect(find(calls, "status = 'GRADING_AI'")[0]?.text).toContain('not exists (select 1 from exams.tombstones');
  });

  it('erased between the writes and the transaction: locks the re-read, emits nothing and erases the late files', async () => {
    const { db, calls } = setup({ waiting: [items, []], tombstoned: true });
    const { artifacts, erased } = store();
    expect(await drainAiRequests({ db, artifacts })).toMatchObject({ stale: 1 });
    expect(find(calls, "status = 'GRADING_AI'")[1]?.text).toContain('for update of x');
    expect(outbox(calls)).toEqual([]);
    expect(erased).toEqual([USER]);
    expect(find(calls, 'pgmq.archive')).toHaveLength(1);
  });

  it('dead-letters a malformed message, and reads nothing while the Storage breaker is open', async () => {
    const bad = setup({ messages: [{ attemptId: 'nope' }] });
    expect(await drainAiRequests({ db: bad.db, artifacts: store().artifacts })).toMatchObject({ 'dead-lettered': 1 });
    expect(find(bad.calls, 'pgmq.send')[0]?.values[0]).toBe('exams_ai_requests_dlq');

    const open = setup();
    expect(await drainAiRequests({ db: open.db, artifacts: store(undefined, false).artifacts })).toMatchObject({ read: 0 });
    expect(open.calls).toEqual([]);
  });
});
