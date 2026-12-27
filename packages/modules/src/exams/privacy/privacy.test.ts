import type { Sql } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { examsPrivacy } from '../events/privacy.js';

const USER = '01JTESTEXAMSPR1VACY0000001';

function recorder() {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      return { rows: [{ n: 0 }] as unknown as R[] };
    },
  };
  return { tx, calls };
}

// The full export and erasure run against Postgres in test/integration/exams/privacy.test.ts.
describe('examsPrivacy', () => {
  it('reads and deletes only the given user, never with select *', async () => {
    const { tx, calls } = recorder();
    await examsPrivacy.export(tx, USER);
    await examsPrivacy.erase(tx, USER);
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/where (user_id|message ->> 'userId') = \$1/);
      expect(c.text).not.toMatch(/select \*/);
    }
  });

  it('leaves the AI step feedback out of the export (ADR-0047)', async () => {
    const { tx, calls } = recorder();
    await examsPrivacy.export(tx, USER);
    expect(calls.map((c) => c.text).join('\n')).not.toContain('ai_feedback');
  });

  it('exports the question text of an answer, and never its key or solution (LRN-04a, LRN-04c)', async () => {
    const { tx, calls } = recorder();
    await examsPrivacy.export(tx, USER);
    expect(calls.map((c) => c.text).join('\n').match(/params.*?,/g)).toEqual(["params -> 'stem' as question,", "params -> 'stem' as question,"]);
    expect(calls.find((c) => c.text.includes('idempotency_keys'))?.text).toContain("result #- '{body,solution}'");
  });

  it('propagates a database failure so the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(examsPrivacy.erase(tx, USER)).rejects.toThrow('db down');
    await expect(examsPrivacy.export(tx, USER)).rejects.toThrow('db down');
  });
});
