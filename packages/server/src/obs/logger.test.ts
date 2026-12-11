import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.js';
import type { LogLevel } from './logger.js';

function capture() {
  const lines: { level: LogLevel; record: Record<string, unknown> }[] = [];
  const logger = createLogger(
    { service: 'web', module: 'exams', sink: (level, line) => lines.push({ level, record: JSON.parse(line) as Record<string, unknown> }), now: () => new Date('2026-12-11T10:00:00Z') },
    { app: 'qmath' },
  );
  return { lines, logger };
}

describe('createLogger', () => {
  it('writes one JSON object per call with ts, level, service and module', () => {
    const { lines, logger } = capture();
    logger.info('exam submitted', { correlationId: 'abcdefgh', examId: 'E1' });
    expect(lines).toEqual([
      {
        level: 'info',
        record: { ts: '2026-12-11T10:00:00.000Z', level: 'info', msg: 'exam submitted', service: 'web', module: 'exams', app: 'qmath', correlationId: 'abcdefgh', examId: 'E1' },
      },
    ]);
  });

  it('redacts personal data in fields', () => {
    const { lines, logger } = capture();
    logger.warn('bad input', { email: 'eva@example.se', prompt: 'my question', detail: 'mail eva@example.se', err: new Error('x@y.se') });
    expect(lines[0]?.record).toMatchObject({ email: '[redacted]', prompt: '[redacted]', detail: 'mail [email]', err: { errorName: 'Error' } });
    expect(JSON.stringify(lines[0]?.record)).not.toContain('eva@example.se');
  });

  it('does not let fields override the reserved keys', () => {
    const { lines, logger } = capture();
    logger.error('boom', { level: 'debug', service: 'other', msg: 'x' });
    expect(lines[0]?.record).toMatchObject({ level: 'error', service: 'web', msg: 'boom' });
  });

  it('drops a caller-supplied module only when the logger has one', () => {
    const { lines, logger } = capture();
    logger.info('x', { module: 'other' });
    expect(lines[0]?.record['module']).toBe('exams');
    const out: Record<string, unknown>[] = [];
    const bare = createLogger({ service: 'web', sink: (_l, line) => out.push(JSON.parse(line) as Record<string, unknown>) });
    bare.info('x', { module: 'billing' });
    expect(out[0]?.['module']).toBe('billing');
  });

  it('child loggers add bindings', () => {
    const { lines, logger } = capture();
    logger.child({ correlationId: 'corr-1234' }).debug('x');
    expect(lines[0]?.record['correlationId']).toBe('corr-1234');
  });
});
