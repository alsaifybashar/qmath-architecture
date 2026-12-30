import { describe, expect, it } from 'vitest';
import { needsAttention, sumReported } from './attention';

const ok = { module: 'exams', alarmState: 'OK', dlqDepth: 0, breakerState: 'closed' };

describe('needsAttention', () => {
  it('is empty when everything is fine, or nothing is asked', () => {
    expect(needsAttention({ health: { modules: [ok] }, costs: { aiSpend: { spent: 10, cap: 100 } } })).toEqual([]);
    expect(needsAttention({ health: undefined, costs: undefined })).toEqual([]);
  });

  it('lists alarms, breakers, dead letters and spend, worst first', () => {
    const items = needsAttention({
      health: { modules: [{ module: 'billing', alarmState: 'OK', dlqDepth: 3 }, { module: 'tutor', alarmState: 'ALARM', breakerState: 'open' }, { module: 'planner', alarmState: 'OK', breakerState: 'half_open' }] },
      costs: { aiSpend: { spent: 85, cap: 100 } },
    });
    expect(items.map((i) => `${i.tone}:${i.kind}:${i.module ?? ''}`)).toEqual(['bad:alarm:tutor', 'bad:breaker:tutor', 'warn:dlq:billing', 'warn:breaker:planner', 'warn:spend:']);
  });

  it('marks spend at the cap as bad and ignores a missing cap', () => {
    expect(needsAttention({ health: undefined, costs: { aiSpend: { spent: 100, cap: 100 } } })[0]?.tone).toBe('bad');
    expect(needsAttention({ health: undefined, costs: { aiSpend: { spent: 0, cap: 0 } } })).toEqual([]);
  });

  it('does not call a module healthy when it reports no alarm state, or spend healthy when no cap is set', () => {
    const items = needsAttention({ health: { modules: [ok, { module: 'content', alarmState: 'INSUFFICIENT_DATA' }, { module: 'planner', alarmState: '' }] }, costs: { aiSpend: { spent: 5, cap: 0 } } });
    expect(items.map((i) => `${i.kind}:${i.value ?? ''}`)).toEqual(['alarmUnknown:2', 'spendNoCap:']);
    expect(needsAttention({ health: undefined, costs: { aiSpend: { spent: 0, cap: 0 } } })).toEqual([]);
  });

  it('says so when a route did not answer, instead of showing a calm page', () => {
    expect(needsAttention({ health: 'failed', costs: 'failed' }).map((i) => `${i.kind}:${i.section}`)).toEqual(['unreadable:health', 'unreadable:costs']);
  });
});

describe('sumReported', () => {
  it('adds what is reported and is undefined when nothing is', () => {
    expect(sumReported([1, undefined, 2])).toBe(3);
    expect(sumReported([undefined])).toBeUndefined();
    expect(sumReported([])).toBeUndefined();
  });
});
