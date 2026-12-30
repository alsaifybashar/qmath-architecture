import { spendLevel } from './format';

/** Pure: what needs an admin's eye, derived only from what the health and costs routes return. */
export interface HealthInput {
  modules: readonly { module: string; alarmState: string; dlqDepth?: number; breakerState?: string; errors5xx?: number }[];
}
export interface CostsInput {
  aiSpend: { spent: number; cap: number };
}
/** `undefined`: the admin's roles do not cover the route, so it is not asked. `'failed'`: the route did not answer. */
export type Source<T> = T | 'failed' | undefined;

export type AttentionKind = 'alarm' | 'alarmUnknown' | 'breaker' | 'dlq' | 'spend' | 'spendNoCap' | 'unreadable';
export interface Attention {
  kind: AttentionKind;
  tone: 'bad' | 'warn';
  section: 'health' | 'costs';
  module?: string;
  state?: string;
  value?: number;
  ratio?: number;
}

export function needsAttention(input: { health: Source<HealthInput>; costs: Source<CostsInput> }): Attention[] {
  const out: Attention[] = [];
  const { health, costs } = input;
  if (health === 'failed') out.push({ kind: 'unreadable', tone: 'warn', section: 'health' });
  else if (health !== undefined) {
    const unknownAlarm = health.modules.filter((h) => h.alarmState !== 'OK' && h.alarmState !== 'ALARM').length;
    if (unknownAlarm > 0) out.push({ kind: 'alarmUnknown', tone: 'warn', section: 'health', value: unknownAlarm });
    for (const h of health.modules) {
      if (h.alarmState === 'ALARM') out.push({ kind: 'alarm', tone: 'bad', section: 'health', module: h.module });
      if (h.breakerState === 'open' || h.breakerState === 'half_open') {
        out.push({ kind: 'breaker', tone: h.breakerState === 'open' ? 'bad' : 'warn', section: 'health', module: h.module, state: h.breakerState });
      }
      if ((h.dlqDepth ?? 0) > 0) out.push({ kind: 'dlq', tone: 'warn', section: 'health', module: h.module, value: h.dlqDepth as number });
    }
  }
  if (costs === 'failed') out.push({ kind: 'unreadable', tone: 'warn', section: 'costs' });
  else if (costs !== undefined) {
    const level = spendLevel(costs.aiSpend.spent, costs.aiSpend.cap);
    if (level === 'unknown' && costs.aiSpend.spent > 0) out.push({ kind: 'spendNoCap', tone: 'warn', section: 'costs' });
    if (level === 'warning' || level === 'critical') {
      out.push({ kind: 'spend', tone: level === 'critical' ? 'bad' : 'warn', section: 'costs', ratio: costs.aiSpend.spent / costs.aiSpend.cap });
    }
  }
  return out.sort((a, b) => Number(b.tone === 'bad') - Number(a.tone === 'bad'));
}

/** Sums over the modules that report the figure; `undefined` when none does, so a tile says "not reported". */
export function sumReported(values: readonly (number | undefined)[]): number | undefined {
  const reported = values.filter((v): v is number => v !== undefined);
  return reported.length === 0 ? undefined : reported.reduce((a, b) => a + b, 0);
}
