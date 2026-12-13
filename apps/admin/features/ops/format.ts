/** Pure view helpers for the ops pages; no React, so they are unit-tested directly. */

export type Level = 'good' | 'warning' | 'critical' | 'unknown';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
export const formatUsd = (amount: number): string => usd.format(amount);

export const formatPercent = (ratio: number, digits = 0): string => `${(ratio * 100).toFixed(digits)} %`;

/** AI spend against its hard cap (README §5.4): warning from 80 %, critical at the cap. No cap reads as unknown. */
export function spendLevel(spent: number, cap: number): Level {
  if (!(cap > 0)) return 'unknown';
  const ratio = spent / cap;
  return ratio >= 1 ? 'critical' : ratio >= 0.8 ? 'warning' : 'good';
}

export const alarmLevel = (state: string | undefined): Level => (state === 'OK' ? 'good' : state === 'ALARM' ? 'critical' : 'unknown');

export const breakerLevel = (state: string | undefined): Level =>
  state === 'closed' ? 'good' : state === 'half_open' ? 'warning' : state === 'open' ? 'critical' : 'unknown';

/** Rows sorted largest first, each with its share of the largest, for an aligned bar list. */
export function barRows(lines: readonly { key: string; amount: number }[]): { key: string; amount: number; share: number }[] {
  const sorted = [...lines].sort((a, b) => b.amount - a.amount || a.key.localeCompare(b.key));
  const max = sorted[0]?.amount ?? 0;
  return sorted.map((l) => ({ ...l, share: max > 0 ? l.amount / max : 0 }));
}

/** `datetime-local` input (read as UTC) to RFC 3339; empty means no end time. Anything else is invalid. */
export function untilFromInput(value: string): string | undefined | null {
  const v = value.trim();
  if (v === '') return undefined;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const date = new Date(`${v}:00Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** RFC 3339 to the `datetime-local` value the form shows (UTC). */
export const untilToInput = (iso: string | undefined): string => (iso === undefined ? '' : iso.slice(0, 16));
