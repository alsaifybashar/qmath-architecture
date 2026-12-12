import type { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { LEDGER_RETENTION_DAYS, s3ErasureLedger } from './ledger.js';

describe('s3ErasureLedger', () => {
  it('writes one Object Lock object per user under erasure-ledger/', async () => {
    const sent: { input: Record<string, unknown> }[] = [];
    const client = { send: async (command: { input: Record<string, unknown> }) => void sent.push(command) } as unknown as S3Client;
    const entry = { erasureRequestId: 'R', qmathUserId: '01JTESTVSER00000000000000A', erasedAt: '2026-12-19T10:00:00Z', stores: ['profile'] };
    await s3ErasureLedger(client, 'qmath-dev-audit', () => 0).put(entry);
    expect(sent[0]?.input).toMatchObject({
      Bucket: 'qmath-dev-audit',
      Key: 'erasure-ledger/01JTESTVSER00000000000000A.json',
      ObjectLockMode: 'COMPLIANCE',
      ObjectLockRetainUntilDate: new Date(LEDGER_RETENTION_DAYS * 86_400_000),
    });
    expect(JSON.parse(String(sent[0]?.input['Body']))).toEqual(entry);
  });
});
