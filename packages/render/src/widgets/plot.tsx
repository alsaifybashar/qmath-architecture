import { useId, useMemo, useState, type CSSProperties, type InputHTMLAttributes, type ReactNode, type SVGAttributes } from 'react';
import { formatList, formatNumber, sayNumber, type RenderLocale } from '../messages.js';
import { axisAt, axisNumbers, isInside, PLOT, sliderStops, tellsEnds, type Plotted } from './compute.js';
import { longest, WIDE } from './describe.js';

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

/** The values of a widget in their box, announced when they change. `room` is the longest text that can come: the box keeps room for it, so that nothing below moves. */
export const Values = ({ room, ...texts }: { seen: string; said: string; room: string }) => (
  <output className="qm-widget-values" data-room={room}>
    <span>
      <Said {...texts} />
    </span>
  </output>
);

/** `Values` with its first line as the answer to what the student tries, marked when it is found. The two texts always stand apart, so that `said` can wait while `seen` runs. */
export function Verdict({ seen, said, room, isFound }: { seen: string; said: string; room: string; isFound: boolean }) {
  const [verdict = '', ...rest] = seen.split('\n');
  return (
    <output className="qm-widget-values" data-room={room}>
      <span>
        <span aria-hidden="true">
          <span className={`qm-widget-verdict ${isFound ? 'qm-widget-shape' : ''}`}>
            {isFound ? '✓ ' : ''}
            {verdict}
          </span>
          {rest.join('\n')}
        </span>
        <span className="qm-widget-said">{said}</span>
      </span>
    </output>
  );
}

/** The part of the plane that the picture shows; only for a screen reader when the numbers on the axes say the same. With `isMoving` it stays in sight, with room for longer numbers. */
export function Range({ name = 'x', x, y, isOnAxes, isMoving, locale }: { name?: string; x: readonly number[]; y: readonly number[]; isOnAxes: boolean; isMoving: boolean; locale: RenderLocale }) {
  const text = (format: typeof formatNumber, ends = y) => `${name} ∈ [${formatList(x, locale, format)}], y ∈ [${formatList(ends, locale, format)}]`;
  return isOnAxes && !isMoving ? (
    <p className="qm-widget-said">{text(sayNumber)}</p>
  ) : (
    <p className="qm-widget-range" data-room={isMoving ? text(formatNumber, [WIDE, WIDE]) : undefined}>
      <span>
        <Said seen={text(formatNumber)} said={text(sayNumber)} />
      </span>
    </p>
  );
}

/** Above and below the box of a graph, for the numbers. */
const AROUND = { top: 20, bottom: 46 } as const;

/**
 * The axes and curve of y = f(x), with the numbers along the left and the lower edge, where no curve hides them. `lines` end where the picture does; `children`, for marks, draws on top.
 * With `isMoving` the height can change while a slider moves, and the range stays in sight, so that its line does not come and go.
 */
export function Plot({ plot, name = 'x', xMin, xMax, isMoving = false, label, locale, lines, children }: { plot: Plotted; name?: string; xMin: number; xMax: number; isMoving?: boolean; label: string; locale: RenderLocale; lines?: ReactNode; children?: ReactNode }) {
  const clip = useId();
  const { yMin, yMax } = plot;
  const xAxis = axisAt(yMin, yMax, PLOT.height, true);
  const yAxis = axisAt(xMin, xMax, PLOT.width, false);
  const xs = useMemo(() => axisNumbers(xMin, xMax, PLOT.width, locale, (characters) => 17 * characters + 18), [xMin, xMax, locale]);
  const ys = useMemo(() => axisNumbers(yMin, yMax, PLOT.height, locale, () => 44), [yMin, yMax, locale]);
  const left = 18 * Math.max(isMoving ? 5 : 3, ...ys.map(({ text }) => text.length)) + 14;
  const right = Math.max(24, 9 * (xs.at(-1)?.text.length ?? 0));
  const isOnAxes = tellsEnds(xs, [xMin, xMax], locale) && tellsEnds(ys, [yMin, yMax], locale);
  return (
    <>
      <svg viewBox={`${-left} ${-AROUND.top} ${left + PLOT.width + right} ${AROUND.top + PLOT.height + AROUND.bottom}`} role="img" aria-label={label} className="qm-widget-plot">
        {xs.map(({ at, text }) => (
          <g key={at}>
            <line x1={plot.sx(at)} x2={plot.sx(at)} y1={0} y2={PLOT.height} {...LINE} className="qm-widget-grid" />
            <text x={plot.sx(at)} y={PLOT.height + 6} dy="1em" textAnchor="middle" className="qm-widget-number">
              {text}
            </text>
          </g>
        ))}
        {ys.map(({ at, text }) => (
          <g key={at}>
            <line x1={0} x2={PLOT.width} y1={plot.sy(at)} y2={plot.sy(at)} {...LINE} className="qm-widget-grid" />
            <text x={-10} y={plot.sy(at)} dy="0.35em" textAnchor="end" className="qm-widget-number">
              {text}
            </text>
          </g>
        ))}
        {xAxis === undefined ? null : <line x1={0} x2={PLOT.width} y1={xAxis} y2={xAxis} {...LINE} className="qm-widget-axis" />}
        {yAxis === undefined ? null : <line x1={yAxis} x2={yAxis} y1={0} y2={PLOT.height} {...LINE} className="qm-widget-axis" />}
        <clipPath id={clip}>
          <rect x={-3} y={-3} width={PLOT.width + 6} height={PLOT.height + 6} />
        </clipPath>
        <g clipPath={`url(#${clip})`}>
          <path d={plot.d} {...LINE} className="qm-widget-curve" />
          {lines}
        </g>
        {children}
      </svg>
      <Range name={name} x={[xMin, xMax]} y={[yMin, yMax]} isOnAxes={isOnAxes} isMoving={isMoving} locale={locale} />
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

/** The label of a slider. `room` is the longest text that its value can become, so that the slider does not move. */
export const ValueLabel = ({ htmlFor, name, room, children }: { htmlFor: string; name: string; room: string; children: ReactNode }) => (
  <label htmlFor={htmlFor} data-room={`${name}${room}`}>
    <span>
      {name}
      {children}
    </span>
  </label>
);

/** A range input whose line is filled up to its value. */
export const Track = (input: InputHTMLAttributes<HTMLInputElement> & { min: number; max: number; value: number }) => (
  <input type="range" {...input} style={{ '--qm-filled': (input.value - input.min) / (input.max - input.min) } as CSSProperties} />
);

/** A labelled range input: the browser gives it mouse, touch and keyboard control. */
export function StepSlider({ name, text, said = text, room, onChange, ...input }: SliderProps & { step: number; text: string; said?: string; room: string }) {
  const id = useId();
  return (
    <p className="qm-widget-control" style={{ '--qm-steps': (input.max - input.min) / input.step } as CSSProperties}>
      <ValueLabel htmlFor={id} name={`${name} = `} room={room}>
        <Said seen={text} said={said} />
      </ValueLabel>
      <Track id={id} {...input} aria-valuetext={said} onChange={(e) => onChange(Number(e.target.value))} />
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
  const room = useMemo(() => longest(stops.map((stop) => formatNumber(stop, locale, noise))), [stops, locale, noise]);
  const index = Math.max(0, stops.findIndex((stop) => stop >= value));
  return <StepSlider name={name} text={formatNumber(value, locale, noise)} said={sayNumber(value, locale, noise)} room={room} min={0} max={stops.length - 1} step={1} value={index} onChange={(i) => onChange(stops[i] ?? value)} />;
}
