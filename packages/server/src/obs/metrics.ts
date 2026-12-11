import { MODULE_NAMES } from '../next/modules.js';
import type { Logger } from './logger.js';

/**
 * Every allowed metric dimension and the closed set of values it may take (README §13, ADR-0022 intent). A value that
 * is not listed here is rejected, so a user ID, a release string or any other unbounded value cannot become a label.
 */
export const METRIC_DIMENSIONS = {
  module: MODULE_NAMES,
  outcome: ['ok', 'error', 'rejected'],
  status_class: ['2xx', '3xx', '4xx', '5xx'],
  direction: ['input', 'output'],
  model_class: ['haiku', 'sonnet', 'nova'],
  pool: ['free', 'paid'],
  scope: ['daily', 'monthly', 'deep', 'grading', 'global'],
  grading_kind: ['symbolic', 'ai'],
  auth_provider: ['email', 'google', 'microsoft', 'apple'],
  drop_reason: ['invalid', 'oversized', 'rate_limited', 'no_consent'],
} as const satisfies Record<string, readonly string[]>;

export type DimensionName = keyof typeof METRIC_DIMENSIONS;
export type DimensionValue<D extends DimensionName> = (typeof METRIC_DIMENSIONS)[D][number];

export type MetricKind = 'counter' | 'gauge' | 'histogram';

interface MetricSpec {
  kind: MetricKind;
  unit: string;
  dimensions: readonly DimensionName[];
}

/** The metrics of README §13, each with its fixed list of dimensions. */
export const METRICS = {
  http_requests_total: { kind: 'counter', unit: 'requests', dimensions: ['module', 'status_class'] },
  ai_tokens_total: { kind: 'counter', unit: 'tokens', dimensions: ['direction', 'model_class', 'pool'] },
  ai_cost_usd_micros_total: { kind: 'counter', unit: 'micro-usd', dimensions: ['model_class', 'pool'] },
  quota_rejections_total: { kind: 'counter', unit: 'requests', dimensions: ['scope', 'pool'] },
  tutor_busy_total: { kind: 'counter', unit: 'requests', dimensions: [] },
  exam_submissions_total: { kind: 'counter', unit: 'submissions', dimensions: ['outcome'] },
  grading_duration_seconds: { kind: 'histogram', unit: 'seconds', dimensions: ['grading_kind'] },
  signups_total: { kind: 'counter', unit: 'signups', dimensions: ['auth_provider'] },
  analytics_events_dropped_total: { kind: 'counter', unit: 'events', dimensions: ['drop_reason'] },
  dead_letter_depth: { kind: 'gauge', unit: 'messages', dimensions: ['module'] },
  outbox_lag_seconds: { kind: 'gauge', unit: 'seconds', dimensions: ['module'] },
} as const satisfies Record<string, MetricSpec>;

export type MetricName = keyof typeof METRICS;

type DimensionsOf<N extends MetricName> = {
  [D in (typeof METRICS)[N]['dimensions'][number]]: DimensionValue<D>;
};

export interface MetricEvent {
  name: MetricName;
  kind: MetricKind;
  unit: string;
  value: number;
  dimensions: Record<string, string>;
}

export type MetricSink = (event: MetricEvent) => void;

export class MetricError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MetricError';
  }
}

/** Throws a `MetricError` unless the metric exists and its dimensions are exactly its table entry with allowed values. */
export function validateMetric(name: string, dimensions: Record<string, unknown>, value: number): MetricEvent {
  if (!Object.hasOwn(METRICS, name)) throw new MetricError(`unknown metric ${name}`);
  const spec: MetricSpec = METRICS[name as MetricName];
  if (!Number.isFinite(value) || value < 0) throw new MetricError(`metric ${name} needs a finite value >= 0`);
  const allowed: readonly string[] = spec.dimensions;
  for (const key of Object.keys(dimensions)) {
    if (!allowed.includes(key)) throw new MetricError(`metric ${name} has no dimension ${key}`);
  }
  const checked: Record<string, string> = {};
  for (const key of spec.dimensions) {
    const given = dimensions[key];
    const values: readonly string[] = METRIC_DIMENSIONS[key];
    if (typeof given !== 'string' || !values.includes(given)) {
      throw new MetricError(`metric ${name} dimension ${key} is not an allowed value`);
    }
    checked[key] = given;
  }
  return { name: name as MetricName, kind: spec.kind, unit: spec.unit, value, dimensions: checked };
}

export interface MetricsOptions {
  sink: MetricSink;
  /** Throw on an invalid metric (tests, development). Otherwise the sample is dropped and a warning is logged. */
  strict?: boolean | undefined;
  logger?: Logger | undefined;
}

export interface Metrics {
  /** Adds to a counter. */
  increment: <N extends MetricName>(name: N, dimensions: DimensionsOf<N>, value?: number) => void;
  /** Sets a gauge. */
  gauge: <N extends MetricName>(name: N, dimensions: DimensionsOf<N>, value: number) => void;
  /** Records one observation of a histogram. */
  observe: <N extends MetricName>(name: N, dimensions: DimensionsOf<N>, value: number) => void;
}

const KIND_OF_CALL: Record<keyof Metrics, MetricKind> = { increment: 'counter', gauge: 'gauge', observe: 'histogram' };

/** A metric call never breaks a request: outside strict mode a bad sample is dropped and logged. */
export function createMetrics(options: MetricsOptions): Metrics {
  const record = (call: keyof Metrics, name: MetricName, dimensions: Record<string, unknown>, value: number): void => {
    try {
      const event = validateMetric(name, dimensions, value);
      if (event.kind !== KIND_OF_CALL[call]) throw new MetricError(`metric ${name} is a ${event.kind}, not usable with ${call}`);
      options.sink(event);
    } catch (error) {
      if (options.strict) throw error;
      options.logger?.warn('metric dropped', { metric: name, errorName: error instanceof Error ? error.name : typeof error });
    }
  };
  return {
    increment: (name, dimensions, value = 1) => record('increment', name, dimensions, value),
    gauge: (name, dimensions, value) => record('gauge', name, dimensions, value),
    observe: (name, dimensions, value) => record('observe', name, dimensions, value),
  };
}

/** Sink that writes one JSON log line per sample (`type: "metric"`), for Vercel log drains and later aggregation. */
export function logMetricSink(logger: Logger): MetricSink {
  return (event) => logger.info('metric', { type: 'metric', metric: event.name, kind: event.kind, unit: event.unit, value: event.value, dimensions: event.dimensions });
}
