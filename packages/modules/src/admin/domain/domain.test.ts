import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { clientIp } from '@qmath/server';
import { truncateIp } from './audit.js';
import { collectHealth } from './health.js';
import { mfaMethodFromClaims } from './me.js';
import { parseAuditQuery } from './query.js';
import { insertAudit, queryAudit } from '../repo/audit.js';
import { createJob, getJob, markJobFailed, markJobRunning, markJobSucceeded } from '../repo/jobs.js';
import { findActiveAdminRoles } from '../repo/admins.js';
import { unavailableHealthPorts } from './ports/index.js';

describe('truncateIp', () => {
  it.each([
    ['203.0.113.77', '203.0.113.0'],
    ['::ffff:198.51.100.9', '198.51.100.0'],
    ['2001:db8:abcd:12:1:2:3:4', '2001:db8:abcd::'],
    ['2001:db8::1', '2001:db8:0::'],
    ['::1', '0:0:0::'],
    ['2001:0DB8:00AB::5', '2001:db8:ab::'],
  ])('%s -> %s', (ip, expected) => expect(truncateIp(ip)).toBe(expected));

  it.each([[undefined], [''], ['not-an-ip'], ['999.1.1.1'], ['203.0.113.7; drop table']])('drops %s', (ip) =>
    expect(truncateIp(ip)).toBeNull(),
  );

  it('reads the Vercel client address first, then the first forwarded hop', () => {
    expect(clientIp({ 'x-vercel-forwarded-for': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' })).toBe('1.1.1.1');
    expect(clientIp({ 'x-forwarded-for': '2.2.2.2, 3.3.3.3' })).toBe('2.2.2.2');
    expect(clientIp({})).toBeUndefined();
  });
});

describe('mfaMethodFromClaims', () => {
  it('ignores non-MFA methods and malformed entries', () => {
    expect(mfaMethodFromClaims({ amr: ['totp', null, { method: 'password', timestamp: 9 }, { method: 'totp', timestamp: 5 }] })).toBe('totp');
    expect(() => mfaMethodFromClaims({ amr: 'totp' })).toThrow();
  });
});

describe('parseAuditQuery', () => {
  it('defaults to limit 20 with no filters', () => {
    expect(parseAuditQuery(new URLSearchParams())).toEqual({ filter: {}, page: { limit: 20, cursor: undefined } });
  });

  it('treats a bare target as an ID', () => {
    expect(parseAuditQuery(new URLSearchParams('target=abc')).filter).toEqual({ targetId: 'abc' });
  });

  it('collects every problem into extra.errors', () => {
    try {
      parseAuditQuery(new URLSearchParams('bogus=1&from=x&limit=99'));
      expect.unreachable();
    } catch (error) {
      const paths = ((error as { extra: { errors: { path: string }[] } }).extra.errors).map((e) => e.path).sort();
      expect(paths).toEqual(['bogus', 'from', 'limit']);
    }
  });
});

describe('collectHealth', () => {
  it('ignores an out-of-range availability figure', async () => {
    const health = await collectHealth(
      { ...unavailableHealthPorts, availability: { monthlySli: async () => 1.5 } },
      new Date('2026-12-11T12:00:00Z'),
    );
    expect(health).not.toHaveProperty('availabilitySli');
  });
});

describe('repo', () => {
  it('looks up roles for active admins only', async () => {
    const { db, calls } = fakeDb(() => [{ roles: ['auditor'] }]);
    await expect(db.run({ kind: 'system' }, (tx) => findActiveAdminRoles(tx, 'U'))).resolves.toEqual(['auditor']);
    expect(calls[0]?.text).toContain('disabled_at is null');
  });

  it('inserts an audit row without reading it back or setting chain columns', async () => {
    const { db, calls } = fakeDb();
    await db.run({ kind: 'system' }, (tx) =>
      insertAudit(tx, {
        auditId: 'A', phase: 'outcome', requestId: 'R', correlationId: 'corr-12345678', actorUserId: 'U', actorRoles: ['auditor'], ipTruncated: null, aal: 'aal2',
        action: 'x.y', target: { type: 'user', id: 'T' }, reason: undefined, result: 'SUCCESS', diff: { enabled: true },
      }),
    );
    expect(calls[0]?.text).not.toMatch(/returning|prev_hash|row_hash|\bseq\b/);
    expect(calls[0]?.values).toEqual(['A', 'outcome', 'R', 'U', ['auditor'], null, 'aal2', 'x.y', 'user', 'T', null, 'SUCCESS', '{"enabled":true}', 'corr-12345678']);
  });

  it('returns an empty last page for an empty result', async () => {
    const { db } = fakeDb();
    await expect(db.run({ kind: 'system' }, (tx) => queryAudit(tx, {}, { cursor: undefined, limit: 5 }))).resolves.toEqual({ items: [], nextCursor: null });
  });

  it('creates and reads jobs by ID', async () => {
    const { db, calls } = fakeDb(() => [{ job_id: 'J' }]);
    await db.run({ kind: 'system' }, async (tx) => {
      await createJob(tx, { jobId: 'J', kind: 'export', requestedBy: 'U', requestId: 'R' });
      await getJob(tx, 'J');
    });
    expect(calls[0]?.values).toEqual(['J', 'export', 'U', 'R', '{}']);
    expect(calls[1]?.values).toEqual(['J']);
  });

  it('moves a job forward only from an allowed state', async () => {
    const applied = fakeDb(() => [{ job_id: 'J' }]);
    const results = await applied.db.run({ kind: 'system' }, async (tx) => [
      await markJobRunning(tx, 'J'),
      await markJobSucceeded(tx, 'J', { n: 1 }),
      await markJobFailed(tx, 'J', 'CONSUMER_FAILED'),
    ]);
    expect(results).toEqual([true, true, true]);
    expect(applied.calls[0]?.text).toContain("status = 'PENDING'");
    expect(applied.calls[1]?.text).toContain("status in ('PENDING', 'RUNNING')");
    expect(applied.calls[2]?.values).toEqual(['J', 'CONSUMER_FAILED']);
    const stale = fakeDb(() => []);
    await expect(stale.db.run({ kind: 'system' }, (tx) => markJobRunning(tx, 'J'))).resolves.toBe(false);
  });
});
