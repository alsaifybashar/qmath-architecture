import { describe, expect, it, vi } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { reconcileDashboards } from './reconcile.js';

const NOW = Date.parse('2026-12-13T23:30:00Z');
const topicLinks = async () => new Map<string, string[]>();
const U1 = '01JF9A00000000000000000001';
const U2 = '01JF9A00000000000000000002';

describe('reconcileDashboards', () => {
  it('picks stale, non-tombstoned students as the system actor and rebuilds each', async () => {
    const { db, calls } = fakeDb((text) => (text.includes('select distinct user_id') ? [{ user_id: U1 }, { user_id: U2 }] : []));
    expect(await reconcileDashboards(db, { topicLinks, now: NOW, limit: 50 })).toEqual({ due: 2, rebuilt: 2, failed: 0 });
    expect(calls[0]?.text).toContain('adaptive.tombstones');
    expect(calls[0]?.values).toEqual(['2026-12-14', 50]);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(calls.filter((c) => c.text.includes('insert into adaptive.dashboard_summary')).map((c) => c.values[0])).toEqual([U1, U2]);
  });

  it('isolates a failing student: the rest are still rebuilt and the failure is reported', async () => {
    const errors: string[] = [];
    const { db } = fakeDb((text, values) => {
      if (text.includes('select distinct user_id')) return [{ user_id: U1 }, { user_id: U2 }];
      if (text.includes('avg(mastery)') && values[0] === U1) return new Error('deadlock detected');
      return [];
    });
    const result = await reconcileDashboards(db, { topicLinks, now: NOW, onError: (userId) => errors.push(String(userId)) });
    expect(result).toEqual({ due: 2, rebuilt: 1, failed: 1 });
    expect(errors).toEqual([U1]);
  });

  it('reads the topic links once for all students, before the first is locked, and not at all without students', async () => {
    const at: number[] = [];
    let students = [{ user_id: U1 }, { user_id: U2 }];
    const { db, calls } = fakeDb((text) => (text.includes('select distinct user_id') ? students : []));
    const links = async () => (at.push(calls.length), new Map<string, string[]>());
    await reconcileDashboards(db, { topicLinks: links, now: NOW });
    expect(at).toEqual([1]);
    students = [];
    await reconcileDashboards(db, { topicLinks: links, now: NOW });
    expect(at).toHaveLength(1);
  });

  it('rebuilds every student without links when they cannot be read, and reports it once', async () => {
    const onError = vi.fn();
    const { db } = fakeDb((text) => (text.includes('select distinct user_id') ? [{ user_id: U1 }, { user_id: U2 }] : []));
    const down = new Error('content is down');
    expect(await reconcileDashboards(db, { topicLinks: async () => Promise.reject(down), now: NOW, onError })).toEqual({ due: 2, rebuilt: 2, failed: 0 });
    expect(onError.mock.calls).toEqual([[undefined, down]]);
  });
});
