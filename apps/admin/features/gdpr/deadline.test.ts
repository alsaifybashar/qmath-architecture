import { describe, expect, it } from 'vitest';
import { deadlineOf, sortRequests, stateOf } from './deadline';

const now = Date.parse('2026-12-29T12:00:00Z');
const r = (status: string, requestedAt: string, stuck?: boolean) => ({ status, requestedAt, ...(stuck === undefined ? {} : { stuck }) });

describe('gdpr deadline', () => {
  it('is the same day of the next month, or the last day when that month is shorter', () => {
    expect(deadlineOf(r('GRACE', '2026-12-01T00:00:00Z'))).toBe('2027-01-01T00:00:00.000Z');
    expect(deadlineOf(r('GRACE', '2027-01-31T10:00:00Z'))).toBe('2027-02-28T10:00:00.000Z');
    expect(deadlineOf(r('GRACE', '2027-02-01T00:00:00Z'))).toBe('2027-03-01T00:00:00.000Z');
    expect(deadlineOf(r('GRACE', '2028-01-31T00:00:00Z'))).toBe('2028-02-29T00:00:00.000Z');
    expect(deadlineOf(r('GRACE', '2026-12-31T23:30:00Z'))).toBe('2027-01-31T23:30:00.000Z');
  });

  it('gives no deadline, and never crashes, for a date that cannot be read', () => {
    expect(deadlineOf(r('GRACE', 'not a date'))).toBeUndefined();
    expect(stateOf(r('GRACE', 'not a date'), now)).toBe('progress');
  });

  it('maps statuses to a state, overdue before open and in progress', () => {
    expect(stateOf(r('PENDING_APPROVAL', '2026-12-20T00:00:00Z'), now)).toBe('open');
    expect(stateOf(r('GRACE', '2026-12-20T00:00:00Z'), now)).toBe('progress');
    expect(stateOf(r('EXECUTING', '2026-11-01T00:00:00Z'), now)).toBe('overdue');
    expect(stateOf(r('PENDING_APPROVAL', '2026-11-01T00:00:00Z'), now)).toBe('overdue');
    expect(stateOf(r('COMPLETED', '2026-11-01T00:00:00Z'), now)).toBe('done');
    expect(stateOf(r('CANCELLED', '2026-11-01T00:00:00Z'), now)).toBe('cancelled');
    expect(stateOf(r('EXECUTING', '2026-12-20T00:00:00Z', true), now)).toBe('stuck');
  });

  it('puts overdue first, then stuck, open, in progress and closed, without changing the input', () => {
    const list = [r('COMPLETED', '2026-12-10T00:00:00Z'), r('GRACE', '2026-12-20T00:00:00Z'), r('PENDING_APPROVAL', '2026-12-25T00:00:00Z'), r('STUCK', '2026-12-26T00:00:00Z'), r('GRACE', '2026-10-01T00:00:00Z')];
    const sorted = sortRequests(list, now).map((x) => x.status);
    expect(sorted).toEqual(['GRACE', 'STUCK', 'PENDING_APPROVAL', 'GRACE', 'COMPLETED']);
    expect(list[0]?.status).toBe('COMPLETED');
  });

  it('handles an empty list', () => {
    expect(sortRequests([], now)).toEqual([]);
  });
});
