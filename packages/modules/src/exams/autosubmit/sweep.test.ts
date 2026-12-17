import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { autosubmitSweep } from './sweep.js';

const NOW = Date.parse('2026-12-12T10:00:00Z');
const USER = '01JF9A00000000000000000001';
const A1 = '01JF9A00000000000000000011';
const A2 = '01JF9A00000000000000000012';
const A3 = '01JF9A00000000000000000013';
const Q1 = '01JF9A00000000000000000007';
const Q2 = '01JF9A00000000000000000008';
const artifacts = { put: async () => undefined, erase: async () => 0 };
const tf = { type: 'tf', answerKey: true, tolerance: null, units: null, rubric: null };
const symbolic = { type: 'symbolic', answerKey: 'x^2', tolerance: null, units: null, rubric: null };

/** Attempts still ACTIVE in the fake; `closeExam` flips them, so a second submit of the same attempt is skipped. */
function world(due: { attempt_id: string; deadline: Date }[], options: { active?: Set<string>; failOn?: string } = {}) {
  const active = options.active ?? new Set(due.map((a) => a.attempt_id));
  return fakeDb((text, values) => {
    if (text.includes("where status = 'ACTIVE' and deadline <")) return due.map((a) => ({ ...a, user_id: USER }));
    if (text.includes("set status = 'SUBMITTED'")) {
      const id = values[1] as string;
      if (id === options.failOn) return new Error('connection reset');
      if (!active.delete(id)) return [];
      return [{ template_id: '01JF9A00000000000000000006', created_at: new Date(NOW - 3_600_000) }];
    }
    if (text.includes('i.answer, q.type')) return [{ question_id: Q1, answer: true, ...tf }, { question_id: Q2, answer: 'x*x', ...symbolic }];
    return [];
  });
}

const outbox = (calls: { text: string; values: readonly unknown[] }[]) =>
  calls.filter((c) => c.text.includes('.outbox (event_id')).map((c) => JSON.parse(c.values[3] as string) as { 'detail-type': string; data: Record<string, unknown> });

describe('exam-autosubmit sweep', () => {
  it('scans only attempts past deadline + 15 s, as the system actor, oldest first', async () => {
    const { db, calls } = world([]);
    expect(await autosubmitSweep(db, artifacts, { now: NOW })).toEqual({ due: 0, submitted: 0, skipped: 0, failed: 0 });
    expect(calls[0]?.actor).toEqual({ kind: 'system' });
    expect(calls[0]?.text).toContain('order by deadline limit $2');
    expect(calls[0]?.values).toEqual(['2026-12-12T09:59:45.000Z', 500]);
  });

  it('submits each due attempt at deadline + grace, grades auto items, queues symbolic ones and emits exam.submitted', async () => {
    const deadline = new Date(NOW - 120_000);
    const { db, calls } = world([{ attempt_id: A1, deadline }]);
    expect(await autosubmitSweep(db, artifacts, { now: NOW })).toEqual({ due: 1, submitted: 1, skipped: 0, failed: 0 });
    expect(calls.find((c) => c.text.includes("set status = 'SUBMITTED'"))?.values).toEqual([USER, A1, '2026-12-12T09:58:15Z']);
    expect(calls.some((c) => c.text.includes("pgmq.send('exams_symbolic'"))).toBe(true);
    expect(calls.filter((c) => c.actor.kind !== 'system')).toEqual([]);
    expect(outbox(calls)).toMatchObject([
      { 'detail-type': 'exam.submitted', data: { userId: USER, attemptId: A1, reason: 'timeout', submittedAt: '2026-12-12T09:58:15Z', pendingSymbolicItems: 1, pendingAiItems: 0 } },
    ]);
  });

  it('is idempotent: an attempt the student or another sweep already submitted is skipped with no event', async () => {
    const due = [{ attempt_id: A1, deadline: new Date(NOW - 60_000) }];
    const { db, calls } = world(due, { active: new Set() });
    expect(await autosubmitSweep(db, artifacts, { now: NOW })).toEqual({ due: 1, submitted: 0, skipped: 1, failed: 0 });
    expect(outbox(calls)).toEqual([]);
    expect(calls.some((c) => c.text.includes('pgmq.send'))).toBe(false);
  });

  it('isolates failures: one attempt failing does not stop the others, and it is retried next run', async () => {
    const due = [A1, A2, A3].map((attempt_id) => ({ attempt_id, deadline: new Date(NOW - 60_000) }));
    const errors: string[] = [];
    const { db, calls } = world(due, { failOn: A2 });
    const result = await autosubmitSweep(db, artifacts, { now: NOW, onError: (id) => errors.push(id) });
    expect(result).toEqual({ due: 3, submitted: 2, skipped: 0, failed: 1 });
    expect(errors).toEqual([A2]);
    expect(outbox(calls).map((e) => e.data['attemptId'])).toEqual([A1, A3]);
  });

  it('propagates a failed scan so the job run is marked failed', async () => {
    const { db } = { db: fakeDb(() => new Error('database down')).db };
    await expect(autosubmitSweep(db, artifacts, { now: NOW })).rejects.toThrow('database down');
  });
});
