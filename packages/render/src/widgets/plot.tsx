import { useId, type ReactNode } from 'react';
import { formatList, type RenderLocale } from '../messages.js';
import { axisAt, PLOT, sliderStep, type Plotted } from './compute.js';

// Shapes carry their own fill and stroke: the CMS preview has no widget styles, and CSS overrides these attributes.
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

/** A labelled range input: the browser gives it mouse, touch and keyboard control. */
export function Slider({ label, min, max, step = sliderStep(min, max), value, onChange }: { label: string; min: number; max: number; step?: number; value: number; onChange: (value: number) => void }) {
  const id = useId();
  return (
    <p className="qm-widget-control">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </p>
  );
}
