import { signConsumerToken } from '@qmath/events';
import { MaintenanceChecker, ProblemError } from '@qmath/server';
import { describe, expect, it, vi } from 'vitest';
import { createJobRunner, guardConsumer } from './internal';

const NOW = 1_800_000_000_000;
const secrets = () => ({ current: 'test-secret' });
const post = (token?: string) =>
  new Request('https://app.test/api/internal/jobs/exam-autosubmit', {
    method: 'POST',
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  });
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof ProblemError ? e.code : 'thrown'));

describe('createJobRunner', () => {
  const run = vi.fn(async () => ({ submitted: 1 }));
  const report = vi.fn();
  const runner = createJobRunner({ 'exam-autosubmit': { run, report } }, secrets, () => NOW);
  const token = (job: string, secret = 'test-secret') => signConsumerToken(job, secret, NOW / 1000);

  it('runs the job with a valid token', async () => {
    const result = await runner(post(token('exam-autosubmit')), 'exam-autosubmit');
    expect(result).toMatchObject({ status: 200, body: { submitted: 1 } });
  });

  it('refuses a missing, wrong or other-job token with 401, without running', async () => {
    run.mockClear();
    expect(await code(runner(post(), 'exam-autosubmit'))).toBe('UNAUTHENTICATED');
    expect(await code(runner(post(token('exam-autosubmit', 'wrong')), 'exam-autosubmit'))).toBe('UNAUTHENTICATED');
    expect(await code(runner(post(token('queue-metrics')), 'exam-autosubmit'))).toBe('UNAUTHENTICATED');
    expect(await code(runner(post(token('toString')), 'toString'))).toBe('UNAUTHENTICATED');
    expect(run).not.toHaveBeenCalled();
  });

  it('reports a failure with the module reporter and answers 500', async () => {
    run.mockRejectedValueOnce(new Error('db down'));
    expect(await code(runner(post(token('exam-autosubmit')), 'exam-autosubmit'))).toBe('INTERNAL_ERROR');
    expect(report).toHaveBeenCalledOnce();
  });
});

describe('guardConsumer', () => {
  const checker = (enabled: boolean) => new MaintenanceChecker({ module: 'admin', load: async () => ({ enabled }) });
  const request = new Request('https://app.test/api/internal/consumers/admin', { method: 'POST' });

  it('answers 503 MAINTENANCE without reading the queue when given a maintenance checker', async () => {
    const consume = vi.fn();
    expect(await code(guardConsumer('admin', vi.fn(), consume, checker(true))(request))).toBe('MAINTENANCE');
    expect(consume).not.toHaveBeenCalled();
  });

  it('drains without a checker, so config.deployed on the events queue can end maintenance (ADR-0046)', async () => {
    const consume = vi.fn(async () => ({ status: 200, body: {} }));
    expect(await guardConsumer('exams', vi.fn(), consume)(request)).toMatchObject({ status: 200 });
    expect(consume).toHaveBeenCalledOnce();
  });

  it('tags unexpected errors with the module reporter and answers 500', async () => {
    const report = vi.fn();
    const failing = guardConsumer('exams', report, () => Promise.reject(new Error('boom')), checker(false));
    expect(await code(failing(request))).toBe('INTERNAL_ERROR');
    expect(report).toHaveBeenCalledOnce();
  });
});
