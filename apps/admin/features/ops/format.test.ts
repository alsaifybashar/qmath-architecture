import { describe, expect, it } from 'vitest';
import { alarmLevel, barRows, breakerLevel, formatUsd, spendLevel, untilFromInput, untilToInput } from './format';

describe('ops view helpers', () => {
  it('rates AI spend against the cap', () => {
    expect([spendLevel(10, 100), spendLevel(80, 100), spendLevel(100, 100), spendLevel(5, 0)]).toEqual(['good', 'warning', 'critical', 'unknown']);
  });

  it('maps alarm and breaker states, unknown when missing', () => {
    expect([alarmLevel('OK'), alarmLevel('ALARM'), alarmLevel('INSUFFICIENT_DATA'), alarmLevel(undefined)]).toEqual(['good', 'critical', 'unknown', 'unknown']);
    expect([breakerLevel('closed'), breakerLevel('half_open'), breakerLevel('open'), breakerLevel(undefined)]).toEqual(['good', 'warning', 'critical', 'unknown']);
  });

  it('sorts bars largest first with shares of the largest, and survives all zeros', () => {
    expect(barRows([{ key: 'b', amount: 5 }, { key: 'a', amount: 10 }])).toEqual([
      { key: 'a', amount: 10, share: 1 },
      { key: 'b', amount: 5, share: 0.5 },
    ]);
    expect(barRows([{ key: 'x', amount: 0 }])[0]?.share).toBe(0);
    expect(formatUsd(1234.5)).toBe('$1,234.50');
  });

  it('reads the until field as UTC and round-trips it', () => {
    expect(untilFromInput('')).toBeUndefined();
    expect(untilFromInput('2026-12-20T08:30')).toBe('2026-12-20T08:30:00Z');
    expect(untilFromInput('tomorrow')).toBeNull();
    expect(untilToInput('2026-12-20T08:30:00Z')).toBe('2026-12-20T08:30');
  });
});
