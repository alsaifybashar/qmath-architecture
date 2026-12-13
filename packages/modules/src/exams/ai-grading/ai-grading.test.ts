import type { DeleteObjectsCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { dispatchAiGrading } from './dispatch.js';
import { s3ArtifactStore } from './storage.js';

const USER = '01JTESTEXAMSA1GRAD1NG00001';
const ATTEMPT = '01JTESTEXAMSA1GRAD1NGA0001';
const q = (n: number) => `01JTESTEXAMSA1GRAD1NGQ${String(n).padStart(4, '0')}`;

function setup(count: number, opts: { claimNone?: boolean; tombstoned?: boolean } = {}) {
  const pending = Array.from({ length: count }, (_, n) => ({
    attempt_id: ATTEMPT, user_id: USER, question_id: q(n), question_version: 2, answer: { steps: ['x'] }, max_score: '4', tier: 'premium',
  }));
  const { db, calls } = fakeDb((text, values) => {
    if (text.includes('i.ai_request_id is null') && text.includes('select')) return pending;
    if (text.includes('set ai_request_id')) return opts.claimNone ? [] : (values[1] as string[]).map((question_id) => ({ question_id }));
    if (text.includes('exams.tombstones')) return opts.tombstoned ? [{ '?column?': 1 }] : [];
    return [];
  });
  const writes: string[] = [];
  const deleted: string[] = [];
  const write = { put: async (key: string) => void writes.push(key), deleteUser: async (userId: string) => (deleted.push(userId), 1) };
  const events = () =>
    calls.filter((c) => c.text.includes('.outbox')).map((c) => JSON.parse(String(c.values[3])) as { 'detail-type': string; data: { requestId: string; items: unknown[] } });
  return { db, calls, writes, write, events, deleted };
}

describe('dispatchAiGrading', () => {
  it('uploads each answer under the user prefix, then requests the items in the same transaction that marks them', async () => {
    const { db, writes, write, events, calls } = setup(2);
    expect(await dispatchAiGrading(db, write)).toEqual({ requested: 1, items: 2, failed: 0 });
    expect(writes).toEqual([`${USER}/${ATTEMPT}/${q(0)}.json`, `${USER}/${ATTEMPT}/${q(1)}.json`]);
    const [event] = events();
    expect(event).toMatchObject({
      'detail-type': 'ai.grading.requested',
      data: {
        kind: 'exam', attemptId: ATTEMPT, userId: USER, tier: 'premium',
        items: [{ questionId: q(0), answerS3Key: `${USER}/${ATTEMPT}/${q(0)}.json`, gradingPackKey: `grading-packs/${q(0)}/2.json`, maxScore: 4 }, { questionId: q(1) }],
      },
    });
    const mark = calls.find((c) => c.text.includes('set ai_request_id'));
    expect(mark?.values[2]).toBe(event?.data.requestId);
  });

  it('splits a large exam into requests that each stay within the 8 KB event limit', async () => {
    const { db, write, events, calls } = setup(60);
    expect(await dispatchAiGrading(db, write)).toEqual({ requested: 3, items: 60, failed: 0 });
    expect(events().map((e) => e.data.items.length)).toEqual([25, 25, 10]);
    for (const c of calls.filter((x) => x.text.includes('.outbox'))) {
      expect(Buffer.byteLength(JSON.stringify((JSON.parse(String(c.values[3])) as { data: unknown }).data))).toBeLessThan(8192);
    }
  });

  it('requests nothing when a concurrent run already claimed the items, and keeps its upload', async () => {
    const { db, write, events, deleted } = setup(1, { claimNone: true });
    expect(await dispatchAiGrading(db, write)).toEqual({ requested: 0, items: 0, failed: 0 });
    expect(events()).toEqual([]);
    expect(deleted).toEqual([]);
  });

  it('removes the uploaded answers when the user was erased between the upload and the claim', async () => {
    const { db, write, events, deleted } = setup(1, { claimNone: true, tombstoned: true });
    await dispatchAiGrading(db, write);
    expect(events()).toEqual([]);
    expect(deleted).toEqual([USER]);
  });

  it('leaves the items unrequested when Storage fails, so the next run retries', async () => {
    const { db, calls, events } = setup(1);
    const failed: string[] = [];
    const down = { put: async () => Promise.reject(new Error('storage down')), deleteUser: async () => 0 };
    const result = await dispatchAiGrading(db, down, { onError: (id) => failed.push(id) });
    expect(result).toEqual({ requested: 0, items: 0, failed: 1 });
    expect(failed).toEqual([ATTEMPT]);
    expect(calls.some((c) => c.text.includes('set ai_request_id'))).toBe(false);
    expect(events()).toEqual([]);
  });
});

describe('s3ArtifactStore', () => {
  it('puts JSON into exam-artifacts and deletes a user prefix page by page', async () => {
    const sent: object[] = [];
    let pages = [[{ Key: `${USER}/a.json` }, { Key: `${USER}/b.json` }], []];
    const store = s3ArtifactStore({}, async (command) => {
      sent.push(command);
      return command instanceof ListObjectsV2Command ? { Contents: pages.shift() } : {};
    });
    await store.put('k.json', '{}');
    expect((sent[0] as PutObjectCommand).input).toMatchObject({ Bucket: 'exam-artifacts', Key: 'k.json' });
    expect(await store.deleteUser(USER)).toBe(2);
    expect((sent[1] as ListObjectsV2Command).input).toMatchObject({ Bucket: 'exam-artifacts', Prefix: `${USER}/` });
    expect((sent[2] as DeleteObjectsCommand).input.Delete?.Objects).toEqual([{ Key: `${USER}/a.json` }, { Key: `${USER}/b.json` }]);
    pages = [[]];
    expect(await store.deleteUser(USER)).toBe(0);
  });

  it('refuses a prefix that is not a qmathUserId, and fails closed without configuration', async () => {
    await expect(s3ArtifactStore({}, async () => ({})).deleteUser('')).rejects.toThrow('not a qmathUserId');
    await expect(s3ArtifactStore({}).put('k', '{}')).rejects.toThrow('not configured');
  });
});
