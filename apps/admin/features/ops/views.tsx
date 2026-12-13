import type { ReactNode } from "react";
import { barRows, formatUsd, type Level } from "./format";
import type { OpsMessages } from "./messages";

const ICON: Record<Level, string> = {
  good: "✓",
  warning: "!",
  critical: "✕",
  unknown: "?",
};

/** A status is never colour alone: icon, label and colour together (WCAG 1.4.1). */
export function Status({
  level,
  m,
  label,
}: {
  level: Level;
  m: OpsMessages;
  label?: string;
}) {
  return (
    <span className={`qo-status qo-${level}`}>
      <span aria-hidden="true">{ICON[level]}</span> {label ?? m.levels[level]}
    </span>
  );
}

export function Notice({
  notice,
}: {
  notice: { text: string; error: boolean } | undefined;
}) {
  if (notice === undefined) return null;
  return (
    <p
      role={notice.error ? "alert" : "status"}
      className={notice.error ? "qo-error" : "qo-ok"}
    >
      {notice.text}
    </p>
  );
}

/** One series of month-to-date amounts: name, bar and figure per row, largest first. The rows are the table view. */
export function BarList({
  title,
  lines,
  m,
}: {
  title: string;
  lines: readonly { key: string; amount: number }[];
  m: OpsMessages;
}) {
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
export function Meter({
  label,
  ratio,
  children,
}: {
  label: string;
  ratio: number;
  children: ReactNode;
}) {
  const clamped = Math.min(Math.max(ratio, 0), 1);
  return (
    <div className="qo-meter">
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clamped * 100)}
        className="qo-track"
      >
        <span className="qo-bar" style={{ inlineSize: `${clamped * 100}%` }} />
      </div>
      {children}
    </div>
  );
}
