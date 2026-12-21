import { assertPublishable } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import type { LedgerEntry } from './ledger.js';
import { checkTrackers, finalizeErasure, recordErasureCompleted } from './orchestrator.js';

const REQ = '01JTESTERASE0000000000000A';
const USER = '01JTESTVSER00000000000000A';
const NOW = new Date('2026-12-19T10:00:00.123Z');

function tracker(ready = true) {
  return { user_id: USER, participants: ['billing', 'content'], ready };
}

const EXPORT = '01JTESTEXP0RT0000000000000A';

/** An ExportStore that records deletes, or fails every call. */
function fakeExports(down = false) {
  const deleted: string[] = [];
  const fail = () => Promise.reject(new Error('storage down'));
  return {
    deleted,
    store: {
      get: fail,
      put: fail,
      sign: fail,
      delete: async (keys: readonly string[]) => (down ? fail() : void deleted.push(...keys)),
    },
  };
}

function setup(options: { ready?: boolean; failLedger?: boolean; alreadyCompleted?: boolean; storageDown?: boolean } = {}) {
  const ledger: LedgerEntry[] = [];
  const exports = fakeExports(options.storageDown);
  const { db, calls } = fakeDb((text) => {
    if (text.includes('select user_id, participants')) return [tracker(options.ready ?? true)];
    if (text.includes("kind = 'export'")) return [{ request_id: EXPORT, user_id: USER, participants: ['billing'] }];
    if (text.includes('select request_id from profile.dsr where user_id')) return [{ request_id: REQ }];
    if (text.includes('complete_erasure')) return [{ user_id: options.alreadyCompleted ? null : USER }];
    return [];
  });
  const deps = {
    db,
    now: () => NOW,
    exports: exports.store,
    ledger: {
      put: async (entry: LedgerEntry) => {
        if (options.failLedger) throw new Error('s3 down');
        ledger.push(entry);
      },
    },
  };
  return { deps, calls, ledger, deleted: exports.deleted };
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
  it('erases rows and outbox rows through profilePrivacy, writes the ledger, then deletes the auth user last and emits user.erasure.finalized', async () => {
    const { deps, calls, ledger } = setup();
    await expect(finalizeErasure(deps, REQ)).resolves.toBe('finalized');
    expect(ledger).toEqual([
      { erasureRequestId: REQ, qmathUserId: USER, erasedAt: '2026-12-19T10:00:00Z', stores: ['profile', 'billing', 'content'] },
    ]);
    const steps = calls.map((c) => c.text);
    const at = (needle: string) => steps.findIndex((t) => t.includes(needle));
    expect(at('erase_user_rows')).toBeGreaterThan(-1);
    expect(calls.find((c) => c.text.includes('erase_user_rows'))?.values).toEqual([REQ]);
    expect(at('erase_user_rows')).toBeLessThan(at('erase_outbox'));
    expect(at('erase_outbox')).toBeLessThan(at('purge_auth_audit_log'));
    expect(at('purge_auth_audit_log')).toBeLessThan(at('complete_erasure'));
    expect(at('complete_erasure')).toBeLessThan(at('.outbox'));
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    const outbox = calls.find((c) => c.text.includes('.outbox'));
    const envelope = assertPublishable('profile', JSON.parse(String(outbox?.values[3])));
    expect(envelope.data).toEqual({ erasureRequestId: REQ, userId: USER, finalizedAt: '2026-12-19T10:00:00Z' });
  });

  it("deletes the user's export parts and archives before the rows that name them", async () => {
    const { deps, calls, deleted } = setup();
    await finalizeErasure(deps, REQ);
    expect(deleted).toEqual([`staging/${EXPORT}/billing.json`, `exports/qmath-export-${EXPORT}.zip`]);
    const steps = calls.map((c) => c.text);
    expect(steps.findIndex((t) => t.includes("kind = 'export'"))).toBeLessThan(steps.findIndex((t) => t.includes('erase_user_rows')));
  });

  it('fails closed when Storage is down: no rows are erased and no ledger is written', async () => {
    const { deps, calls, ledger } = setup({ storageDown: true });
    await expect(finalizeErasure(deps, REQ)).rejects.toThrow('storage down');
    expect(ledger).toEqual([]);
    expect(calls.some((c) => c.text.includes('erase_user_rows'))).toBe(false);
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
    expect(calls.some((c) => c.text.includes('complete_erasure') || c.text.includes('purge_auth_audit_log'))).toBe(false);
  });

  it('emits no second event when a retry finds the tracker already completed', async () => {
    const { deps, calls } = setup({ alreadyCompleted: true });
    await finalizeErasure(deps, REQ);
    expect(calls.some((c) => c.text.includes('.outbox'))).toBe(false);
  });
});

describe('checkTrackers', () => {
  it('retries ready erasures, stops at the first failure, and reports stale trackers with IDs only', async () => {
    const alerts: unknown[] = [];
    let finalizeCalls = 0;
    const { db } = fakeDb((text) => {
      if (text.includes('order by updated_at limit 100')) return [{ request_id: 'OTHER' }, { request_id: REQ }, { request_id: 'THIRD' }];
      if (text.includes('select user_id, participants')) {
        finalizeCalls += 1;
        return finalizeCalls === 2 ? new Error('ledger down') : [tracker()];
      }
      if (text.includes('complete_erasure')) return [{ user_id: USER }];
      if (text.includes('make_interval')) {
        return [
          { request_id: 'EXP', kind: 'export', missing: ['billing'], deadline: false },
          { request_id: 'ERA', kind: 'erasure', missing: [], deadline: true },
        ];
      }
      return [];
    });
    const result = await checkTrackers({ db, now: () => NOW, exports: fakeExports().store, ledger: { put: async () => undefined }, alert: (a) => alerts.push(a) });
    expect(result).toEqual({ finalized: 1, alerts: 3 });
    expect(finalizeCalls).toBe(2);
    expect(alerts).toEqual([
      { requestId: REQ, kind: 'erasure', reason: 'finalization-failed', missing: [] },
      { requestId: 'EXP', kind: 'export', reason: 'pending-72h', missing: ['billing'] },
      { requestId: 'ERA', kind: 'erasure', reason: 'deadline-day-20', missing: [] },
    ]);
  });
});
