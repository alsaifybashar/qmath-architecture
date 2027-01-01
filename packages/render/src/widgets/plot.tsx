import { useId, useMemo, useState, type ReactNode, type SVGAttributes } from 'react';
import { formatList, formatNumber, sayNumber, type RenderLocale } from '../messages.js';
import { axisAt, isInside, PLOT, sliderStops, type Plotted } from './compute.js';

// Shapes carry their own fill and stroke, for the lines that widgets.css gives no colour; CSS overrides these attributes.
export const LINE = { fill: 'none', stroke: 'currentColor', vectorEffect: 'non-scaling-stroke' } as const;

/** A number as an index: F₀, v₁₂. */
export const digits = (n: number) => String(n).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'.charAt(Number(d)));

/** How the curves of one graph differ, in this order: by pattern as well as colour. Dashes are in screen pixels. */
export const CURVES: readonly SVGAttributes<SVGElement>[] = [
  {},
  { className: 'qm-widget-curve-2', strokeDasharray: '12 6' },
  { className: 'qm-widget-curve-3', strokeDasharray: '0 6', strokeLinecap: 'round', strokeWidth: 3.5 },
  { className: 'qm-widget-curve-4', strokeDasharray: '14 6 3 6' },
];

/** Names each curve beside a piece of its line, in the order of `CURVES`, and then the hollow dots, if there are any. */
export function Legend({ names, dots }: { names: readonly string[]; dots?: string }) {
  return (
    <ul className="qm-widget-legend">
      {names.map((name, i) => (
        <li key={i}>
          <svg className="qm-widget-key" aria-hidden="true">
            <line x1={2} x2={46} y1={6} y2={6} strokeWidth={2} {...LINE} {...CURVES[i]} />
          </svg>
          <span>{name}</span>
        </li>
      ))}
      {dots === undefined ? null : (
        <li>
          <svg className="qm-widget-key" aria-hidden="true">
            <circle cx={24} cy={6} r={4} strokeWidth={2} {...LINE} className={CURVES[1]?.className} />
          </svg>
          <span>{dots}</span>
        </li>
      )}
    </ul>
  );
}

/** `seen` on the page and `said` by a screen reader, in one element: each change of a live region is announced once. */
export function Said({ seen, said }: { seen: string; said: string }) {
  if (seen === said) return seen;
  return (
    <>
      <span aria-hidden="true">{seen}</span>
      <span className="qm-widget-said">{said}</span>
    </>
  );
}

/** The values under a widget, announced when they change. */
export const Values = (texts: { seen: string; said: string }) => (
  <output className="qm-widget-values">
    <Said {...texts} />
  </output>
);

/**
 * `Values` with its first line as the answer to what the student tries, marked when it is found. The two texts always stand
 * apart, so that `said` can wait while `seen` runs. `seen` keeps its room when it is short, so that what is below stays put.
 */
export function Verdict({ seen, more, said, isFound }: { seen: string; more: string; said: string; isFound: boolean }) {
  const [verdict = '', ...rest] = seen.split('\n');
  return (
    <output className="qm-widget-values">
      <span aria-hidden="true" className="qm-widget-now">
        <span className={`qm-widget-verdict ${isFound ? 'qm-widget-shape' : ''}`}>
          {isFound ? '✓ ' : ''}
          {verdict}
        </span>
        {rest.join('\n')}
      </span>
      <span aria-hidden="true">{more}</span>
      <span className="qm-widget-said">{said}</span>
    </output>
  );
}

/** The part of the plane that the picture shows. */
export function Range({ name = 'x', x, y, locale }: { name?: string; x: readonly number[]; y: readonly number[]; locale: RenderLocale }) {
  const text = (format: typeof formatNumber) => `${name} ∈ [${formatList(x, locale, format)}], y ∈ [${formatList(y, locale, format)}]`;
  return (
    <p className="qm-widget-range">
      <Said seen={text(formatNumber)} said={text(sayNumber)} />
    </p>
  );
}

/** The axes and curve of y = f(x), with a small margin so marks at the ends stay whole; `children` draws on top. */
export function Plot({ plot, name = 'x', xMin, xMax, label, locale, children }: { plot: Plotted; name?: string; xMin: number; xMax: number; label: string; locale: RenderLocale; children?: ReactNode }) {
  const xAxis = axisAt(plot.yMin, plot.yMax, PLOT.height, true);
  const yAxis = axisAt(xMin, xMax, PLOT.width, false);
  return (
    <>
      <svg viewBox={`-10 -10 ${PLOT.width + 20} ${PLOT.height + 20}`} role="img" aria-label={label}>
        {xAxis === undefined ? null : <line x1={0} x2={PLOT.width} y1={xAxis} y2={xAxis} {...LINE} className="qm-widget-axis" />}
        {yAxis === undefined ? null : <line x1={yAxis} x2={yAxis} y1={0} y2={PLOT.height} {...LINE} className="qm-widget-axis" />}
        <path d={plot.d} {...LINE} className="qm-widget-curve" />
        {children}
      </svg>
      <Range name={name} x={[xMin, xMax]} y={[plot.yMin, plot.yMax]} locale={locale} />
    </>
  );
}

/** A dot on the curve, or an arrowhead at the edge that the value lies beyond. */
export function Mark({ x, y, className, hollow = false }: { x: number; y: number; className: string | undefined; hollow?: boolean }) {
  if (isInside(y)) return <circle cx={x} cy={y} r={8} {...(hollow ? { ...LINE, strokeWidth: 3 } : { fill: 'currentColor' })} className={className} />;
  const [tip, base] = y < 0 ? [-8, 8] : [PLOT.height + 8, PLOT.height - 8];
  return <path d={`M${x} ${tip}L${x - 9} ${base}H${x + 9}Z`} fill="currentColor" className={className} />;
}

interface SliderProps {
  name: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}

/** A labelled range input: the browser gives it mouse, touch and keyboard control. */
export function StepSlider({ name, text, said = text, onChange, ...input }: SliderProps & { step: number; text: string; said?: string }) {
  const id = useId();
  return (
    <p className="qm-widget-control">
      <label htmlFor={id}>
        {name} = <Said seen={text} said={said} />
      </label>
      <input id={id} type="range" {...input} aria-valuetext={said} onChange={(e) => onChange(Number(e.target.value))} />
    </p>
  );
}

/**
 * A slider over the round values between its ends. A native `step` counts from `min`, so from -3.14 it would miss 0 and
 * 3.14; this one moves through a list of values instead. A value below `noise` shows as 0.
 */
export function Slider({ name, min, max, value, onChange, locale, noise }: SliderProps & { locale: RenderLocale; noise?: number }) {
  const [start] = useState(value);
  const stops = useMemo(() => sliderStops(min, max, start), [min, max, start]);
  const index = Math.max(0, stops.findIndex((stop) => stop >= value));
  return <StepSlider name={name} text={formatNumber(value, locale, noise)} said={sayNumber(value, locale, noise)} min={0} max={stops.length - 1} step={1} value={index} onChange={(i) => onChange(stops[i] ?? value)} />;
}
