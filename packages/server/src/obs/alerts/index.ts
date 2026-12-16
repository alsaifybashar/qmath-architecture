import { METRICS, METRIC_DIMENSIONS } from '../metrics.js';
import type { DimensionName, MetricKind, MetricName } from '../metrics.js';

export type RunbookId = `RB-${number}${number}` | `PB-${number}${number}`;

/** Where an alert is evaluated. Only `metric` alerts read the fixed metric table; the others are vendor rules. */
export type AlertSource = 'metric' | 'job' | 'sentry' | 'uptime' | 'event' | 'vendor';

/** The one aggregation that fits each metric kind: the worst gauge sample, the counter total, the histogram p95. */
export const AGGREGATION_OF_KIND = { gauge: 'max', counter: 'sum', histogram: 'p95' } as const satisfies Record<MetricKind, string>;

export interface MetricCondition {
  metric: MetricName;
  aggregation: (typeof AGGREGATION_OF_KIND)[MetricKind];
  /** Fixed dimension values the samples must have. */
  where?: Partial<Record<DimensionName, string>>;
  /** Dimensions evaluated separately, so one module's breach names that module. */
  groupBy?: readonly DimensionName[];
  op: '>' | '==';
  threshold: number;
  windowMinutes: number;
  /** Evaluated only between these hours, Europe/Stockholm. */
  activeHours?: readonly [from: number, to: number];
}

export interface AlertDefinition {
  id: string;
  title: string;
  source: AlertSource;
  /** The threshold as alerts.md states it. */
  threshold: string;
  /** Every alert pages (README §13), so every alert names a runbook (ADR-0040 intent). The first one is primary. */
  runbooks: readonly [RunbookId, ...RunbookId[]];
  condition?: MetricCondition;
}

/** The alert set of README §13. docs/operations/alerts.md lists the same IDs; a test keeps the two in step. */
export const ALERTS = [
  { id: 'availability-check', title: 'Availability check failing', source: 'uptime', threshold: 'any of the 3 checks fails for 5 consecutive minutes', runbooks: ['RB-03', 'RB-11'] },
  { id: 'module-error-rate', title: 'Error-rate spike per module', source: 'sentry', threshold: 'errors > 5 % of transactions per module tag for 5 min', runbooks: ['RB-03'] },
  { id: 'admin-new-issue', title: 'New issue in the admin app', source: 'sentry', threshold: 'first event of a new issue with app=admin', runbooks: ['RB-03'] },
  {
    id: 'dead-letter-depth',
    title: 'Dead-letter queue not empty',
    source: 'metric',
    threshold: 'dead_letter_depth > 0 for any module',
    runbooks: ['RB-07'],
    condition: { metric: 'dead_letter_depth', aggregation: 'max', groupBy: ['module'], op: '>', threshold: 0, windowMinutes: 5 },
  },
  {
    id: 'outbox-lag',
    title: 'Outbox lag',
    source: 'metric',
    threshold: 'outbox_lag_seconds > 900 for any module',
    runbooks: ['RB-07'],
    condition: { metric: 'outbox_lag_seconds', aggregation: 'max', groupBy: ['module'], op: '>', threshold: 900, windowMinutes: 5 },
  },
  { id: 'stale-job', title: 'Stale scheduled job', source: 'job', threshold: 'a platform.job_runs entry has no success for 2 of its intervals', runbooks: ['RB-07'] },
  { id: 'ai-spend-ladder', title: 'AI spend ladder step', source: 'event', threshold: 'ai.spend.threshold.crossed at 70, 85, 95 or 100 %', runbooks: ['RB-06', 'PB-03'] },
  { id: 'bedrock-breaker-open', title: 'Bedrock breaker open', source: 'job', threshold: 'the tutor breaker state is OPEN (ai.circuit.changed)', runbooks: ['RB-08'] },
  { id: 'bedrock-throttles', title: 'Bedrock throttles', source: 'sentry', threshold: 'any ThrottlingException with module=tutor', runbooks: ['RB-08'] },
  {
    id: 'no-exam-submissions',
    title: 'No exam submissions',
    source: 'metric',
    threshold: 'exam_submissions_total{outcome=ok} == 0 for 2 h between 08:00 and 22:00',
    runbooks: ['PB-02'],
    condition: { metric: 'exam_submissions_total', aggregation: 'sum', where: { outcome: 'ok' }, op: '==', threshold: 0, windowMinutes: 120, activeHours: [8, 22] },
  },
  { id: 'vercel-spend', title: 'Vercel spend at 80 %', source: 'vendor', threshold: 'on-demand usage at 80 % of the Spend Management limit', runbooks: ['PB-03'] },
  { id: 'supabase-spend', title: 'Supabase spend at 80 %', source: 'vendor', threshold: 'organization cost at 80 % of the monthly ceiling', runbooks: ['PB-03'] },
  { id: 'aws-budget', title: 'AWS budget at 80 %', source: 'vendor', threshold: 'actual > 80 %, actual > 100 % or forecast > 100 % of a budget', runbooks: ['PB-03', 'RB-06'] },
] as const satisfies readonly AlertDefinition[];

/** Problems with an alert set against the fixed metric table; empty when every definition is sound. */
export function validateAlerts(alerts: readonly AlertDefinition[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const alert of alerts) {
    const at = (msg: string) => problems.push(`${alert.id}: ${msg}`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(alert.id)) at('id must be kebab-case');
    if (seen.has(alert.id)) at('duplicate id');
    seen.add(alert.id);
    if (alert.runbooks.length === 0) at('names no runbook');
    for (const id of alert.runbooks) if (!/^(RB|PB)-\d\d$/.test(id)) at(`runbook ${id} is not an RB-/PB- ID`);

    const c = alert.condition;
    if ((alert.source === 'metric') !== (c !== undefined)) {
      at('a metric alert needs a condition, and only a metric alert has one');
      continue;
    }
    if (!c) continue;
    if (!Object.hasOwn(METRICS, c.metric)) {
      at(`unknown metric ${c.metric}`);
      continue;
    }
    const spec = METRICS[c.metric];
    const dims: readonly string[] = spec.dimensions;
    if (c.aggregation !== AGGREGATION_OF_KIND[spec.kind]) at(`a ${spec.kind} is aggregated with ${AGGREGATION_OF_KIND[spec.kind]}`);
    for (const [dim, value] of Object.entries(c.where ?? {})) {
      if (!dims.includes(dim)) at(`metric ${c.metric} has no dimension ${dim}`);
      else if (!(METRIC_DIMENSIONS[dim as DimensionName] as readonly string[]).includes(value)) at(`${value} is not an allowed ${dim}`);
    }
    for (const dim of c.groupBy ?? []) if (!dims.includes(dim)) at(`metric ${c.metric} has no dimension ${dim}`);
    if (!Number.isFinite(c.threshold) || c.threshold < 0) at('threshold must be a finite number >= 0');
    if (!Number.isInteger(c.windowMinutes) || c.windowMinutes < 1) at('window must be a whole number of minutes >= 1');
    if (c.activeHours && !(c.activeHours[0] >= 0 && c.activeHours[0] < c.activeHours[1] && c.activeHours[1] <= 24)) at('active hours must be 0 <= from < to <= 24');
  }
  return problems;
}

