import { ProblemError } from '@qmath/server';
import { describe, expect, it, vi } from 'vitest';
import { createCostSnapshotCron } from './job';

const request = (token?: string) =>
  new Request('https://admin.test/api/internal/jobs/cost-snapshot', token === undefined ? {} : { headers: { authorization: `Bearer ${token}` } });

describe('cost-snapshot cron', () => {
  const result = { day: '2026-12-15', sources: [{ source: 'vercel' as const, status: 'failed' as const, lines: 0, error: 'vercel billing HTTP 500' }] };

  it('refuses a missing or wrong secret without running', async () => {
    const run = vi.fn(async () => result);
    const cron = createCostSnapshotCron({ run, secret: () => 'cron-secret', report: vi.fn() });
    for (const token of [undefined, 'wrong']) {
      await expect(cron(request(token))).rejects.toBeInstanceOf(ProblemError);
    }
    const unset = createCostSnapshotCron({ run, secret: () => undefined, report: vi.fn() });
    await expect(unset(request(''))).rejects.toBeInstanceOf(ProblemError);
    expect(run).not.toHaveBeenCalled();
  });

  it('runs with the secret and reports each failed source', async () => {
    const report = vi.fn();
    const cron = createCostSnapshotCron({ run: async () => result, secret: () => 'cron-secret', report });
    await expect(cron(request('cron-secret'))).resolves.toMatchObject({ status: 200, body: result });
    expect(report).toHaveBeenCalledOnce();
  });
});
