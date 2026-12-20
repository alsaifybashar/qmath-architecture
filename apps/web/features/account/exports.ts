import type { ProfileComponents } from '@qmath/contracts/api';
import type { ApiResult } from '../exams/api';
import { POLL_LIMIT_MS, pollDelay } from '../exams/clock';
import { call } from '../exercises/api';

export type ExportItem = ProfileComponents['schemas']['ExportStatus'];
export type ExportPage = ProfileComponents['schemas']['ExportPage'];

export const isWorking = (status: ExportItem['status']) => status === 'PENDING' || status === 'PROCESSING';

/** The per-export GET: the only answer that carries a (15-minute) download URL. */
export const getExport = (exportRequestId: string) => call<ExportItem>(`/profile/v1/me/exports/${encodeURIComponent(exportRequestId)}`);

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

/**
 * Polls an export while it is pending or processing: 2, 4, 8 s, then up to 30 s apart, for 5 minutes (api.md §2.8).
 * Network errors and 5xx keep polling; a finished export or a 4xx ends it. Undefined when it is still working at the
 * limit, or when `signal` aborts.
 */
export async function pollExport(
  exportRequestId: string,
  signal: AbortSignal,
  get: (exportRequestId: string) => Promise<ApiResult<ExportItem>> = getExport,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = sleep,
  now: () => number = Date.now,
): Promise<ApiResult<ExportItem> | undefined> {
  const started = now();
  for (let n = 0; now() - started + pollDelay(n) <= POLL_LIMIT_MS; n++) {
    await wait(pollDelay(n), signal);
    if (signal.aborted) return undefined;
    const polled = await get(exportRequestId);
    if (signal.aborted) return undefined;
    if (polled.ok ? !isWorking(polled.body.status) : polled.problem.status > 0 && polled.problem.status < 500) return polled;
  }
  return undefined;
}

/** A fresh download URL for a READY export, or the export's new state (an export can expire while the page is open). */
export async function downloadLink(
  exportRequestId: string,
  get: (exportRequestId: string) => Promise<ApiResult<ExportItem>> = getExport,
): Promise<{ url: string } | { item: ExportItem } | { failed: true }> {
  const answer = await get(exportRequestId);
  if (!answer.ok) return { failed: true };
  if (answer.body.status === 'READY' && answer.body.downloadUrl !== undefined) return { url: answer.body.downloadUrl };
  return { item: answer.body };
}
