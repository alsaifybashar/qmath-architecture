import { describe, expect, it } from 'vitest';
import { MODULE_NAMES } from '../next/modules.js';
import { createLogger } from './logger.js';
import { METRICS, METRIC_DIMENSIONS, MetricError, createMetrics, logMetricSink, validateMetric } from './metrics.js';
import type { MetricEvent } from './metrics.js';

const FORBIDDEN = ['user_id', 'userid', 'qmathuserid', 'uid', 'release', 'version', 'correlationid', 'email', 'sha', 'commit', 'session', 'ip'];

describe('fixed dimension table', () => {
  it('has no dimension that names a user, release or other unbounded value', () => {
    for (const name of Object.keys(METRIC_DIMENSIONS)) {
      expect(FORBIDDEN.some((bad) => name.toLowerCase().replace(/_/g, '').includes(bad.replace(/_/g, '')))).toBe(false);
    }
  });

  it('keeps every dimension value set small and free of ID-shaped values', () => {
    for (const [name, values] of Object.entries(METRIC_DIMENSIONS)) {
      expect(values.length, name).toBeLessThanOrEqual(MODULE_NAMES.length);
      for (const value of values) expect(value, name).toMatch(/^[a-z0-9_]{1,16}$|^\dxx$/);
    }
  });

  it('only lets a metric use dimensions that exist in the table', () => {
    for (const [name, spec] of Object.entries(METRICS)) {
      for (const dimension of spec.dimensions) expect(Object.keys(METRIC_DIMENSIONS), name).toContain(dimension);
    }
  });

  it('covers the metrics named in README §13', () => {
    expect(Object.keys(METRICS)).toEqual(
      expect.arrayContaining([
        'ai_tokens_total',
        'ai_cost_usd_micros_total',
        'quota_rejections_total',
        'tutor_busy_total',
        'exam_submissions_total',
        'grading_duration_seconds',
        'signups_total',
        'analytics_events_dropped_total',
        'dead_letter_depth',
        'outbox_lag_seconds',
      ]),
    );
  });
});

describe('validateMetric', () => {
  it('accepts exactly the listed dimensions with allowed values', () => {
    expect(validateMetric('ai_tokens_total', { direction: 'input', model_class: 'haiku', pool: 'free' }, 120)).toEqual({
      name: 'ai_tokens_total',
      kind: 'counter',
      unit: 'tokens',
      value: 120,
      dimensions: { direction: 'input', model_class: 'haiku', pool: 'free' },
    });
    expect(validateMetric('tutor_busy_total', {}, 1).dimensions).toEqual({});
  });

  it('rejects a user ID or release string as a dimension', () => {
    expect(() => validateMetric('exam_submissions_total', { outcome: 'ok', userId: '01HZ' }, 1)).toThrow(MetricError);
    expect(() => validateMetric('exam_submissions_total', { outcome: 'ok', release: 'abc123' }, 1)).toThrow(MetricError);
  });

  it('rejects a value outside the set, including ID-shaped values', () => {
    expect(() => validateMetric('dead_letter_depth', { module: '01HZXXXXXXXXXXXXXXXXXXXXXX' }, 1)).toThrow(/allowed value/);
    expect(() => validateMetric('dead_letter_depth', { module: 'billing-v2' }, 1)).toThrow(MetricError);
  });

  it('rejects a missing dimension, an unknown metric and a bad value', () => {
    expect(() => validateMetric('ai_tokens_total', { direction: 'input' }, 1)).toThrow(MetricError);
    expect(() => validateMetric('nope', {}, 1)).toThrow(/unknown metric/);
    expect(() => validateMetric('__proto__', {}, 1)).toThrow(/unknown metric/);
    expect(() => validateMetric('tutor_busy_total', {}, Number.NaN)).toThrow(MetricError);
    expect(() => validateMetric('tutor_busy_total', {}, -1)).toThrow(MetricError);
  });
});

describe('createMetrics', () => {
  it('sends valid samples to the sink', () => {
    const events: MetricEvent[] = [];
    const metrics = createMetrics({ sink: (e) => events.push(e), strict: true });
    metrics.increment('exam_submissions_total', { outcome: 'ok' });
    metrics.gauge('dead_letter_depth', { module: 'billing' }, 3);
    metrics.observe('grading_duration_seconds', { grading_kind: 'ai' }, 41.5);
    expect(events.map((e) => [e.name, e.value])).toEqual([
      ['exam_submissions_total', 1],
      ['dead_letter_depth', 3],
      ['grading_duration_seconds', 41.5],
    ]);
  });

  it('refuses the wrong call for the kind of metric', () => {
    const metrics = createMetrics({ sink: () => undefined, strict: true });
    expect(() => metrics.gauge('exam_submissions_total' as never, { outcome: 'ok' } as never, 1)).toThrow(/not usable/);
  });

  it('throws in strict mode and drops with a warning otherwise', () => {
    const events: MetricEvent[] = [];
    const lines: string[] = [];
    const logger = createLogger({ service: 'web', sink: (_l, line) => lines.push(line) });
    const bad = { module: 'user-01HZ' } as never;
    expect(() => createMetrics({ sink: (e) => events.push(e), strict: true }).gauge('dead_letter_depth', bad, 1)).toThrow(MetricError);
    createMetrics({ sink: (e) => events.push(e), logger }).gauge('dead_letter_depth', bad, 1);
    expect(events).toEqual([]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('metric dropped');
    expect(lines[0]).not.toContain('user-01HZ');
  });

  it('logMetricSink writes a JSON line with the metric name intact', () => {
    const lines: string[] = [];
    const logger = createLogger({ service: 'web', sink: (_l, line) => lines.push(line) });
    createMetrics({ sink: logMetricSink(logger), strict: true }).increment('http_requests_total', { module: 'exams', status_class: '5xx' });
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
      type: 'metric',
      metric: 'http_requests_total',
      value: 1,
      dimensions: { module: 'exams', status_class: '5xx' },
    });
  });
});
