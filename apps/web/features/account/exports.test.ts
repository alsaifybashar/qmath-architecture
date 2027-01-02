import { describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../exams/api';
import { downloadLink, pollExport, pollOutcome, signInAgainPath, type ExportItem } from './exports';

const ID = '01JTESTEXP0RT0000000000000';
const item = (status: ExportItem['status'], extra: Partial<ExportItem> = {}): ApiResult<ExportItem> => ({
  ok: true,
  status: 200,
  body: { exportRequestId: ID, status, requestedAt: '2026-12-20T10:00:00Z', ...extra },
});
const failure = (status: number): ApiResult<ExportItem> => ({ ok: false, problem: { status } });

function clock() {
  let t = 0;
  const waits: number[] = [];
  return { waits, now: () => t, wait: async (ms: number) => void (waits.push(ms), (t += ms)) };
}

describe('pollExport', () => {
  it('backs off 2, 4, 8, 16, 30 s through PENDING and PROCESSING and stops at READY', async () => {
    const c = clock();
    const replies = [item('PENDING'), item('PROCESSING'), failure(503), item('PROCESSING'), item('READY', { downloadUrl: 'https://s/x' })];
    const end = await pollExport(ID, new AbortController().signal, async () => replies.shift() ?? failure(500), c.wait, c.now);
    expect(end).toEqual(item('READY', { downloadUrl: 'https://s/x' }));
    expect(c.waits).toEqual([2_000, 4_000, 8_000, 16_000, 30_000]);
  });

  it('stops on FAILED and on a 4xx, and gives up after 5 minutes', async () => {
    expect(await pollExport(ID, new AbortController().signal, async () => item('FAILED'), clock().wait, clock().now)).toEqual(item('FAILED'));
    const c = clock();
    expect(await pollExport(ID, new AbortController().signal, async () => failure(404), c.wait, c.now)).toEqual(failure(404));
    const slow = clock();
    const get = vi.fn(async () => item('PROCESSING'));
    expect(await pollExport(ID, new AbortController().signal, get, slow.wait, slow.now)).toBeUndefined();
    expect(slow.now()).toBeLessThanOrEqual(5 * 60_000);
    expect(get).toHaveBeenCalledTimes(13);
  });

  it('with the real timer, an abort mid-wait ends the poll at once without another request', async () => {
    const controller = new AbortController();
    const get = vi.fn(async () => item('PROCESSING'));
    const started = Date.now();
    const polling = pollExport(ID, controller.signal, get);
    setTimeout(() => controller.abort(), 20);
    expect(await polling).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(get).not.toHaveBeenCalled();
  });

  it('stops quietly when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const get = vi.fn(async () => item('READY'));
    expect(await pollExport(ID, controller.signal, get, async () => undefined, () => 0)).toBeUndefined();
    expect(get).not.toHaveBeenCalled();
  });
});

describe('downloadLink', () => {
  it('returns the fresh URL of a READY export', async () => {
    expect(await downloadLink(ID, async () => item('READY', { downloadUrl: 'https://s/x' }))).toEqual({ url: 'https://s/x' });
  });

  it('returns the new state when the export expired meanwhile, and a failure otherwise', async () => {
    expect(await downloadLink(ID, async () => item('EXPIRED'))).toEqual({ item: { exportRequestId: ID, status: 'EXPIRED', requestedAt: '2026-12-20T10:00:00Z' } });
    expect(await downloadLink(ID, async () => failure(503))).toEqual({ failed: true });
    expect(await downloadLink(ID, async () => failure(401))).toEqual({ signIn: true, reauth: false });
  });
});

describe('pollOutcome', () => {
  it('shows a new state, offers a manual check only after the 5-minute limit, and handles refusals', () => {
    expect(pollOutcome(item('READY'))).toEqual({ kind: 'item', item: { exportRequestId: ID, status: 'READY', requestedAt: '2026-12-20T10:00:00Z' } });
    expect(pollOutcome(undefined)).toEqual({ kind: 'stuck' });
    expect(pollOutcome({ ok: false, problem: { status: 401, code: 'UNAUTHENTICATED' } })).toEqual({ kind: 'signIn', reauth: false });
    expect(pollOutcome({ ok: false, problem: { status: 401, code: 'REAUTH_REQUIRED' } })).toEqual({ kind: 'signIn', reauth: true });
    expect(pollOutcome(failure(404))).toEqual({ kind: 'unavailable' });
  });

  it('signs in again and comes back to the account page, as the request flow does', () => {
    expect(signInAgainPath('sv', true)).toBe('/sv/sign-in?next=%2Fsv%2Faccount&reauth=1');
    expect(signInAgainPath('en', false)).toBe('/en/sign-in?next=%2Fen%2Faccount');
  });
});
