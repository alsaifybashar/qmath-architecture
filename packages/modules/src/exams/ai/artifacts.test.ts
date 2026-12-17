import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { s3ExamArtifacts } from './artifacts.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';

describe('s3ExamArtifacts', () => {
  it('puts answers into exam-artifacts', async () => {
    const sent: unknown[] = [];
    await s3ExamArtifacts({}, async (c) => void sent.push(c)).put(`${USER}/a/q.json`, '"x"');
    expect(sent[0]).toBeInstanceOf(PutObjectCommand);
    expect((sent[0] as PutObjectCommand).input).toMatchObject({ Bucket: 'exam-artifacts', Key: `${USER}/a/q.json` });
  });

  it("erases every page of the student's prefix and counts the files", async () => {
    const sent: (ListObjectsV2Command | DeleteObjectsCommand)[] = [];
    const pages = [
      { Contents: [{ Key: `${USER}/a/q.json` }, { Key: `${USER}/a/q.feedback.json` }], IsTruncated: true, NextContinuationToken: 't' },
      { Contents: [{ Key: `${USER}/b/q.json` }], IsTruncated: false },
    ];
    const store = s3ExamArtifacts({}, async (c) => {
      sent.push(c as never);
      return c instanceof ListObjectsV2Command ? pages.shift() : {};
    });
    expect(await store.erase(USER)).toBe(3);
    const lists = sent.filter((c) => c instanceof ListObjectsV2Command);
    expect(lists.map((c) => c.input)).toEqual([
      { Bucket: 'exam-artifacts', Prefix: `${USER}/` },
      { Bucket: 'exam-artifacts', Prefix: `${USER}/`, ContinuationToken: 't' },
    ]);
    expect(sent.filter((c) => c instanceof DeleteObjectsCommand)).toHaveLength(2);
  });

  it('refuses a non-ULID user, and throws when Storage reports a failed delete or is not configured', async () => {
    const send = async (c: unknown) => (c instanceof ListObjectsV2Command ? { Contents: [{ Key: `${USER}/x` }] } : { Errors: [{ Key: `${USER}/x` }] });
    await expect(s3ExamArtifacts({}, send).erase('')).rejects.toThrow('ULID');
    await expect(s3ExamArtifacts({}, send).erase(USER)).rejects.toThrow('erase failed');
    await expect(s3ExamArtifacts({}).put('k', 'b')).rejects.toThrow('not configured');
  });

  it('opens the breaker after 5 failures in a row: no call goes out, and available() says so', async () => {
    let calls = 0;
    const store = s3ExamArtifacts({}, async () => { calls += 1; throw new Error('timeout'); }, () => 0);
    for (let n = 0; n < 5; n++) await expect(store.put('k', 'b')).rejects.toThrow('timeout');
    expect(store.available()).toBe(false);
    await expect(store.put('k', 'b')).rejects.toThrow('open');
    expect(calls).toBe(5);
  });
});
