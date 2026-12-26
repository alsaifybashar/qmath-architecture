import { useId, useMemo, useState, type ReactNode } from 'react';
import { formatList, type RenderLocale } from '../messages.js';
import { axisAt, PLOT, sliderStops, type Plotted } from './compute.js';

// Shapes carry their own fill and stroke, for the lines that widgets.css gives no colour; CSS overrides these attributes.
export const LINE = { fill: 'none', stroke: 'currentColor', vectorEffect: 'non-scaling-stroke' } as const;

/** The axes and curve of y = f(x), with a small margin so marks at the ends stay whole; `children` draws on top. */
export function Plot({ plot, xMin, xMax, label, locale, children }: { plot: Plotted; xMin: number; xMax: number; label: string; locale: RenderLocale; children?: ReactNode }) {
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
      <p className="qm-widget-range">
        x ∈ [{formatList([xMin, xMax], locale)}], y ∈ [{formatList([plot.yMin, plot.yMax], locale)}]
      </p>
    </>
  );
}

interface SliderProps {
  name: string;
  text: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}

/** A labelled range input: the browser gives it mouse, touch and keyboard control. */
export function StepSlider({ name, text, onChange, ...input }: SliderProps & { step: number }) {
  const id = useId();
  return (
    <p className="qm-widget-control">
      <label htmlFor={id}>
        {name} = {text}
      </label>
      <input id={id} type="range" {...input} aria-valuetext={text} onChange={(e) => onChange(Number(e.target.value))} />
    </p>
  );
}

/**
 * A slider over the round values between its ends. A native `step` counts from `min`, so from -3.14 it would miss 0 and
 * 3.14; this one moves through a list of values instead.
 */
export function Slider({ min, max, value, onChange, ...rest }: SliderProps) {
  const [start] = useState(value);
  const stops = useMemo(() => sliderStops(min, max, start), [min, max, start]);
  const index = Math.max(0, stops.findIndex((stop) => stop >= value));
  return <StepSlider {...rest} min={0} max={stops.length - 1} step={1} value={index} onChange={(i) => onChange(stops[i] ?? value)} />;
}
