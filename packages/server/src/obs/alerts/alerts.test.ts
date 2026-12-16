import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { METRICS } from '../metrics.js';
import { ALERTS, validateAlerts } from './index.js';
import type { AlertDefinition } from './index.js';

const doc = (path: string) => readFileSync(fileURLToPath(new URL(`../../../../../docs/operations/${path}`, import.meta.url)), 'utf8');
const catalogue = new Set([...doc('runbooks/README.md').matchAll(/^\| ((?:RB|PB)-\d\d) \|/gm)].map((m) => m[1]));
const alertsDoc = doc('alerts.md');

const dlq = ALERTS.find((a) => a.id === 'dead-letter-depth') as AlertDefinition;
const withCondition = (patch: Record<string, unknown>) => ({ ...dlq, condition: { ...dlq.condition, ...patch } }) as AlertDefinition;

describe('the alert set', () => {
  it('is valid against the fixed metric table', () => {
    expect(validateAlerts(ALERTS)).toEqual([]);
  });

  it('links every alert only to runbooks in the catalogue', () => {
    expect(catalogue.size).toBeGreaterThan(10);
    for (const alert of ALERTS) for (const id of alert.runbooks) expect(catalogue, `${alert.id} → ${id}`).toContain(id);
  });

  it('matches alerts.md row for row: id, source, threshold and runbooks', () => {
    const section = alertsDoc.slice(alertsDoc.indexOf('## 2.'), alertsDoc.indexOf('## 3.'));
    const rows = [...section.matchAll(/^\| `([a-z0-9-]+)` \|(.*)\|$/gm)].map(([, id = '', cells = '']) => ({ id, cells }));
    expect(rows.map((r) => r.id)).toEqual(ALERTS.map((a) => a.id));
    for (const alert of ALERTS) {
      const row = rows.find((r) => r.id === alert.id)?.cells ?? '';
      expect(row, alert.id).toContain(`\`${alert.source}\``);
      expect(row, alert.id).toContain(alert.threshold);
      for (const id of alert.runbooks) expect(row, alert.id).toContain(id);
    }
  });

  it('names only metrics of the fixed table anywhere in alerts.md', () => {
    const named = [...alertsDoc.matchAll(/`([a-z]+(?:_[a-z]+)*_(?:total|seconds|depth|micros_total))`/g)].map(([, name = '']) => name);
    expect(named.length).toBeGreaterThan(0);
    for (const name of named) expect(Object.keys(METRICS), name).toContain(name);
  });
});

describe('validateAlerts', () => {
  it.each([
    ['an unknown metric', withCondition({ metric: 'user_logins_total' }), 'unknown metric'],
    ['a dimension the metric lacks', withCondition({ groupBy: ['pool'] }), 'no dimension pool'],
    ['a filter value outside the table', withCondition({ where: { module: 'u_01J' } }), 'not an allowed module'],
    ['a user ID as a filter', withCondition({ where: { user_id: '01J' } }), 'no dimension user_id'],
    ['the wrong aggregation for the kind', withCondition({ aggregation: 'sum' }), 'aggregated with max'],
    ['a negative threshold', withCondition({ threshold: -1 }), 'threshold'],
    ['a zero window', withCondition({ windowMinutes: 0 }), 'window'],
    ['inverted active hours', withCondition({ activeHours: [22, 8] }), 'active hours'],
    ['no runbook', { ...dlq, runbooks: [] as unknown as AlertDefinition['runbooks'] }, 'names no runbook'],
    ['a runbook that is not an ID', { ...dlq, runbooks: ['see wiki'] as unknown as AlertDefinition['runbooks'] }, 'not an RB-/PB- ID'],
    ['a metric alert without a condition', { id: dlq.id, title: dlq.title, source: dlq.source, threshold: dlq.threshold, runbooks: dlq.runbooks }, 'needs a condition'],
    ['a vendor alert with a condition', { ...dlq, source: 'vendor' as const }, 'needs a condition'],
    ['a bad id', { ...dlq, id: 'DLQ Depth' }, 'kebab-case'],
  ])('rejects %s', (_label, alert, problem) => {
    expect(validateAlerts([alert]).join('\n')).toContain(problem);
  });

  it('rejects a duplicate id', () => {
    expect(validateAlerts([dlq, dlq])).toEqual(['dead-letter-depth: duplicate id']);
  });
});
