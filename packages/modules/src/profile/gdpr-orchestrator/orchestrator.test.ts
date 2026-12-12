import { assertPublishable } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import type { LedgerEntry } from './ledger.js';
import { checkTrackers, finalizeErasure, recordErasureCompleted } from './orchestrator.js';

const REQ = '01JTESTERASE0000000000000A';
const USER = '01JTESTVSER00000000000000A';
const NOW = new Date('2026-12-19T10:00:00.123Z');

function tracker(ready = true) {
  return { user_id: USER, tenant_id: 'b2c', participants: ['billing', 'content'], ready };
}

function setup(options: { ready?: boolean; failLedger?: boolean; alreadyCompleted?: boolean } = {}) {
  const ledger: LedgerEntry[] = [];
  const { db, calls } = fakeDb((text) => {
    if (text.includes('select user_id, tenant_id, participants')) return [tracker(options.ready ?? true)];
    if (text.includes("set status = 'COMPLETED'")) return options.alreadyCompleted ? [] : [{ request_id: REQ }];
    return [];
  });
  const deps = {
    db,
    now: () => NOW,
    ledger: {
      put: async (entry: LedgerEntry) => {
        if (options.failLedger) throw new Error('s3 down');
        ledger.push(entry);
      },
    },
  };
  return { deps, calls, ledger };
}

describe('recordErasureCompleted', () => {
  it.each([
    [[{ done: false }], 'pending'],
    [[{ done: true }], 'ready'],
    [[], 'ignored'],
  ] as const)('answers %j as %s', async (rows, expected) => {
    const { db, calls } = fakeDb(() => [...rows]);
    const result = await db.run({ kind: 'system' }, (tx) =>
      recordErasureCompleted(tx, { erasureRequestId: REQ, userId: USER, module: 'content' }),
    );
    expect(result).toBe(expected);
    expect(calls[0]?.text).toContain("status = 'IN_PROGRESS' and $3 = any (participants)");
    expect(calls[0]?.values).toEqual([REQ, USER, 'content']);
  });
});

describe('finalizeErasure', () => {
  it('erases rows, writes the ledger, then deletes the auth user last and emits user.erasure.finalized', async () => {
    const { deps, calls, ledger } = setup();
    await expect(finalizeErasure(deps, REQ)).resolves.toBe('finalized');
    expect(ledger).toEqual([
      { erasureRequestId: REQ, qmathUserId: USER, erasedAt: '2026-12-19T10:00:00Z', stores: ['profile', 'billing', 'content'] },
    ]);
    const steps = calls.map((c) => c.text);
    const at = (needle: string) => steps.findIndex((t) => t.includes(needle));
    expect(at('erase_user_rows')).toBeLessThan(at('profile.erased'));
    expect(at('profile.erased')).toBeLessThan(at('delete_auth_user'));
    expect(at('delete_auth_user')).toBeLessThan(at('.outbox'));
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    const outbox = calls.find((c) => c.text.includes('.outbox'));
    const envelope = assertPublishable('profile', JSON.parse(String(outbox?.values[3])));
    expect(envelope.data).toEqual({ erasureRequestId: REQ, userId: USER, finalizedAt: '2026-12-19T10:00:00Z' });
  });

  it('does nothing until every participant is done', async () => {
    const { deps, calls, ledger } = setup({ ready: false });
    await expect(finalizeErasure(deps, REQ)).resolves.toBe('not-ready');
    expect(ledger).toEqual([]);
    expect(calls.some((c) => c.text.includes('erase_user_rows'))).toBe(false);
  });

  it('fails closed when the ledger write fails: the auth user stays and nothing is finalised', async () => {
    const { deps, calls } = setup({ failLedger: true });
    await expect(finalizeErasure(deps, REQ)).rejects.toThrow('s3 down');
    expect(calls.some((c) => c.text.includes('delete_auth_user') || c.text.includes('profile.erased'))).toBe(false);
  });

  it('emits no second event when a retry finds the tracker already completed', async () => {
    const { deps, calls } = setup({ alreadyCompleted: true });
    await finalizeErasure(deps, REQ);
    expect(calls.some((c) => c.text.includes('.outbox'))).toBe(false);
  });
});

describe('checkTrackers', () => {
  it('retries ready erasures, isolates a failing one, and reports stale trackers with IDs only', async () => {
    const alerts: unknown[] = [];
    let finalizeCalls = 0;
    const { db } = fakeDb((text) => {
      if (text.includes('order by updated_at limit 100')) return [{ request_id: REQ }, { request_id: 'OTHER' }];
      if (text.includes('select user_id, tenant_id, participants')) {
        finalizeCalls += 1;
        return finalizeCalls === 1 ? new Error('db blip') : [tracker()];
      }
      if (text.includes("set status = 'COMPLETED'")) return [{ request_id: 'OTHER' }];
      if (text.includes('make_interval')) {
        return [
          { request_id: 'EXP', kind: 'export', missing: ['billing'], deadline: false },
          { request_id: 'ERA', kind: 'erasure', missing: [], deadline: true },
        ];
      }
      return [];
    });
    const result = await checkTrackers({ db, now: () => NOW, ledger: { put: async () => undefined }, alert: (a) => alerts.push(a) });
    expect(result).toEqual({ finalized: 1, alerts: 2 });
    expect(alerts).toEqual([
      { requestId: REQ, kind: 'erasure', reason: 'finalization-failed', missing: [] },
      { requestId: 'EXP', kind: 'export', reason: 'pending-72h', missing: ['billing'] },
      { requestId: 'ERA', kind: 'erasure', reason: 'deadline-day-20', missing: [] },
    ]);
  });
});
