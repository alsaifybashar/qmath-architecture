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
  const checker = (enabled: boolean) => new MaintenanceChecker({ module: 'exams', load: async () => ({ enabled }) });
  const request = new Request('https://app.test/api/internal/consumers/exams', { method: 'POST' });

  it('answers 503 MAINTENANCE without reading the queue', async () => {
    const consume = vi.fn();
    expect(await code(guardConsumer('exams', checker(true), vi.fn(), consume)(request))).toBe('MAINTENANCE');
    expect(consume).not.toHaveBeenCalled();
  });

  it('drains when the module is live and tags unexpected errors', async () => {
    const report = vi.fn();
    const ok = guardConsumer('exams', checker(false), report, async () => ({ status: 200, body: {} }));
    expect(await ok(request)).toMatchObject({ status: 200 });
    const failing = guardConsumer('exams', checker(false), report, () => Promise.reject(new Error('boom')));
    expect(await code(failing(request))).toBe('INTERNAL_ERROR');
    expect(report).toHaveBeenCalledOnce();
  });
});
