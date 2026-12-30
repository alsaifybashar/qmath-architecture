import type { ReactNode } from 'react';
import { ScrollTable, StatusBadge, type BadgeTone } from '../../components/ui/ui';
import { alarmLevel, barRows, breakerLevel, formatUsd, type Level } from './format';
import type { OpsMessages } from './messages';

const TONE: Record<Level, BadgeTone> = { good: 'good', warning: 'warn', critical: 'bad', unknown: 'neutral' };

/** A status is never colour alone: the badge carries icon, label and colour together (WCAG 1.4.1). */
export function Status({ level, m, label }: { level: Level; m: OpsMessages; label?: string }) {
  return <StatusBadge tone={TONE[level]}>{label ?? m.levels[level]}</StatusBadge>;
}

export function Notice({ notice }: { notice: { text: string; error: boolean } | undefined }) {
  if (notice === undefined) return null;
  return (
    <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'qo-error' : 'qo-ok'}>
      {notice.text}
    </p>
  );
}

/** One series of month-to-date amounts: name, bar and figure per row, largest first. The rows are the table view. */
export function BarList({ title, lines, m }: { title: string; lines: readonly { key: string; amount: number }[]; m: OpsMessages }) {
  return (
    <table className="qo-bars">
      <caption>{title}</caption>
      <thead className="qo-sr">
        <tr>
          <th scope="col">{title}</th>
          <th scope="col">{m.amount}</th>
        </tr>
      </thead>
      <tbody>
        {barRows(lines).map((row) => (
          <tr key={row.key} title={`${row.key}: ${formatUsd(row.amount)}`}>
            <th scope="row">{row.key}</th>
            <td>
              <div className="qo-row">
                <span className="qo-lane" aria-hidden="true">
                  <span
                    className="qo-bar"
                    style={{
                      inlineSize: `${Math.max(row.share * 100, row.amount > 0 ? 1 : 0)}%`,
                    }}
                  />
                </span>
                <span className="qo-figure">{formatUsd(row.amount)}</span>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A single ratio against a limit: a same-ramp track, the figure as text, and the status beside it. */
export function Meter({ label, ratio, children }: { label: string; ratio: number; children: ReactNode }) {
  const clamped = Math.min(Math.max(ratio, 0), 1);
  return (
    <div className="qo-meter">
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped * 100)} className="qo-track">
        <span className="qo-bar" style={{ inlineSize: `${clamped * 100}%` }} />
      </div>
      {children}
    </div>
  );
}

interface ModuleRow {
  module: string;
  alarmState: string;
  p95Ms?: number;
  errors5xx?: number;
  dlqDepth?: number;
  breakerState?: string;
}

/** One row per module from the health snapshot; a figure the route does not report says so. */
export function ModuleTable({ rows, m, caption, notReported }: { rows: readonly ModuleRow[]; m: OpsMessages; caption: ReactNode; notReported: string }) {
  const num = (v: number | undefined, unit = '') => (v === undefined ? <span className="qa-muted">{notReported}</span> : `${v}${unit}`);
  return (
    <ScrollTable label={m.module}>
      <table className="qo-table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{m.module}</th>
            <th scope="col">{m.alarm}</th>
            <th scope="col">{m.p95}</th>
            <th scope="col">{m.errors5xx}</th>
            <th scope="col">{m.dlq}</th>
            <th scope="col">{m.breaker}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((h) => (
            <tr key={h.module}>
              <th scope="row">{h.module}</th>
              <td><Status level={alarmLevel(h.alarmState)} m={m} {...(h.alarmState === 'OK' || h.alarmState === 'ALARM' ? { label: h.alarmState } : {})} /></td>
              <td className="qo-num">{num(h.p95Ms === undefined ? undefined : Math.round(h.p95Ms), ' ms')}</td>
              <td className="qo-num">{num(h.errors5xx)}</td>
              <td className="qo-num">{num(h.dlqDepth)}</td>
              <td>{h.breakerState === undefined ? <span className="qa-muted">{notReported}</span> : <Status level={breakerLevel(h.breakerState)} m={m} label={h.breakerState} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollTable>
  );
}
