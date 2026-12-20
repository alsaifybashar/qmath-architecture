import { describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../exams/api';
import { downloadLink, pollExport, type ExportItem } from './exports';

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
  });
});
