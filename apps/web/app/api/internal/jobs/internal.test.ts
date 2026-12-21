import { signConsumerToken } from '@qmath/events';
import { MaintenanceChecker, ProblemError } from '@qmath/server';
import { describe, expect, it, vi } from 'vitest';
import { setErrorReporter } from '@qmath/server/obs';
import { alertDeadLetters, createJobRunner, guardConsumer } from './internal';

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

  describe('while its module is in maintenance', () => {
    const checker = (enabled: boolean) => new MaintenanceChecker({ module: 'exams', load: async () => ({ enabled }) });
    const gated = (enabled: boolean) => {
      const job = { run: vi.fn(async () => ({ submitted: 1 })), report: vi.fn(), maintenance: checker(enabled) };
      const logger = { info: vi.fn() };
      return { job, logger, runner: createJobRunner({ 'exam-autosubmit': job }, secrets, () => NOW, logger) };
    };

    it('skips the work with a 200, logs the skip and reports nothing', async () => {
      const { job, logger, runner: paused } = gated(true);
      expect(await paused(post(token('exam-autosubmit')), 'exam-autosubmit')).toEqual({
        status: 200, body: { skipped: 'maintenance' }, headers: { 'cache-control': 'no-store' },
      });
      expect(job.run).not.toHaveBeenCalled();
      expect(job.report).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith('job skipped', { type: 'job_skipped', job: 'exam-autosubmit', reason: 'maintenance' });
    });

    it('runs as usual when the module is not in maintenance', async () => {
      const { job, logger, runner: open } = gated(false);
      expect(await open(post(token('exam-autosubmit')), 'exam-autosubmit')).toMatchObject({ status: 200, body: { submitted: 1 } });
      expect(job.run).toHaveBeenCalledOnce();
      expect(logger.info).not.toHaveBeenCalled();
    });

    it('still answers 401 to a bad token before reading the flag', async () => {
      const { job, logger, runner: paused } = gated(true);
      expect(await code(paused(post(), 'exam-autosubmit'))).toBe('UNAUTHENTICATED');
      expect(job.run).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });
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

describe('alertDeadLetters', () => {
  it('sends one dead-letter-depth alert per module with a dead-lettered message, and none for failed readers', () => {
    const sent: { message: unknown; context: unknown }[] = [];
    setErrorReporter((message, context) => void sent.push({ message, context }));
    try {
      const alerted = alertDeadLetters(
        ['admin', 'profile', 'exams', 'tutor', 'billing'],
        [
          { status: 'fulfilled', value: { deadLetterDepth: 0 } },
          { status: 'fulfilled', value: { deadLetterDepth: 2 } },
          { status: 'fulfilled', value: [{ deadLetterDepth: 0 }, { deadLetterDepth: 1 }] },
          { status: 'fulfilled', value: [{ deadLetterDepth: 0 }] },
          { status: 'rejected', reason: new Error('down') },
        ],
      );
      expect(alerted).toEqual(['profile', 'exams']);
      expect(sent).toEqual(
        ['profile', 'exams'].map((module) => ({
          message: `RB-07: dead-letter queue not empty (dead-letter-depth, ${module})`,
          context: { module, alert: 'dead-letter-depth' },
        })),
      );
    } finally {
      setErrorReporter(undefined);
    }
  });

  it('is a no-op without a Sentry reporter (no SENTRY_DSN)', () => {
    expect(alertDeadLetters(['profile'], [{ status: 'fulfilled', value: { deadLetterDepth: 1 } }])).toEqual(['profile']);
  });
});
