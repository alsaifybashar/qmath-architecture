import { useEffect, useRef, useState, type ReactNode } from 'react';
import './results.css';
import type { Locale } from '../../../i18n/config';
import { insightMessages } from './messages';

export const CHART = { width: 600, height: 200 } as const;
/** For a chart that has a card of its own. */
export const TALL = 300;

/** The frame of each chart: three lines with their values, and the first and last date below. Its numbers also stand in an `AsTable`. */
export function Chart({ label, scale = ['100 %', '50 %', '0 %'], ends, height = CHART.height, children }: { label: string; scale?: readonly string[]; height?: number; ends: readonly [string, string]; children: ReactNode }) {
  return (
    <div className="qm-dash-chart">
      <svg viewBox={`0 0 ${CHART.width} ${height}`} role="img" aria-label={label}>
        <path d={[0, 0.5, 1].map((y) => `M0 ${y * height}H${CHART.width}`).join('')} className="qm-dash-grid" />
        {children}
      </svg>
      <div aria-hidden="true" className="qm-dash-scale">
        {scale.map((value) => (
          <span key={value}>{value}</span>
        ))}
      </div>
      <div aria-hidden="true" className="qm-dash-dates">
        {ends.map((end, i) => (
          <span key={i}>{end}</span>
        ))}
      </div>
    </div>
  );
}

/** `x` and `share` go from 0 to 1. */
export interface Dot {
  x: number;
  share: number;
  title: string;
  passed?: boolean;
}
export const Line = ({ dots, height = CHART.height }: { dots: readonly Dot[]; height?: number }) => {
  const at = dots.map((d) => ({ ...d, x: d.x * CHART.width, y: (1 - Math.min(1, Math.max(0, d.share))) * height }));
  return (
    <>
      <polyline points={at.map((d) => `${d.x},${d.y}`).join(' ')} className="qm-dash-line" />
      {at.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r="7" className="qm-dash-end" data-passed={d.passed}>
          <title>{d.title}</title>
        </circle>
      ))}
    </>
  );
};

/** Behind a line of text when `when`, as for a chart on a phone. */
export const Fold = ({ when, title, children }: { when: boolean; title: string; children: ReactNode }) =>
  when ? (
    <details className="qm-ins-fold">
      <summary>{title}</summary>
      {children}
    </details>
  ) : (
    <>{children}</>
  );

/** Can be reached with the keyboard only when it is wider than its place, as with large text. Only then it needs a name of its own. */
export function AsTable({ name, head, rows, locale }: { name: string; head: readonly string[]; rows: readonly (readonly string[])[]; locale: Locale }) {
  const box = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const sizes = new ResizeObserver(([entry]) => entry && setScrolls(entry.target.scrollWidth > entry.target.clientWidth));
    if (box.current) sizes.observe(box.current);
    return () => sizes.disconnect();
  }, []);
  return (
    <Fold when title={insightMessages(locale).asTable}>
      <div ref={box} className="qm-ins-table" {...(scrolls ? { role: 'group', 'aria-label': name, tabIndex: 0 } : {})}>
        <table>
          <thead>
            <tr>
              {head.map((cell) => (
                <th key={cell} scope="col">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([first, ...cells], i) => (
              <tr key={i}>
                <th scope="row">{first}</th>
                {cells.map((cell, n) => (
                  <td key={n}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Fold>
  );
}
