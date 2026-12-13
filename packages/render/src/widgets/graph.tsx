'use client';

import { useId, useMemo, useState } from 'react';
import { compile } from '../expr.js';
import { renderMessages, type RenderLocale } from '../messages.js';
import type { GraphWidget } from './registry.js';
import { axisAt, PLOT, plotPath } from './compute.js';
import { Caption } from './caption.js';

/** y = f(x) with optional parameter sliders; recomputed in the browser on every slider move (FR-LRN-02). */
export default function Graph({ widget, locale }: { widget: GraphWidget; locale: RenderLocale }) {
  const sliders = useMemo(() => widget.sliders ?? [], [widget]);
  const f = useMemo(() => compile(widget.fn, ['x', ...sliders.map((s) => s.name)]), [widget.fn, sliders]);
  const [params, setParams] = useState(() => Object.fromEntries(sliders.map((s) => [s.name, s.value ?? s.min])));
  const { d, yMin, yMax } = useMemo(() => plotPath(f, widget.xMin, widget.xMax, params), [f, widget.xMin, widget.xMax, params]);
  const id = useId();
  const xAxis = axisAt(yMin, yMax, PLOT.height, true);
  const yAxis = axisAt(widget.xMin, widget.xMax, PLOT.width, false);
  return (
    <figure className="qm-widget">
      <svg viewBox={`0 0 ${PLOT.width} ${PLOT.height}`} role="img" aria-label={renderMessages(locale).graphOf(widget.fn)}>
        {xAxis === undefined ? null : <line x1={0} x2={PLOT.width} y1={xAxis} y2={xAxis} className="qm-widget-axis" />}
        {yAxis === undefined ? null : <line x1={yAxis} x2={yAxis} y1={0} y2={PLOT.height} className="qm-widget-axis" />}
        <path d={d} className="qm-widget-curve" />
      </svg>
      <p className="qm-widget-range">
        x ∈ [{widget.xMin}, {widget.xMax}], y ∈ [{yMin.toPrecision(3)}, {yMax.toPrecision(3)}]
      </p>
      {sliders.map((s) => (
        <p key={s.name} className="qm-widget-control">
          <label htmlFor={`${id}-${s.name}`}>
            {s.name} = {params[s.name]}
          </label>
          <input
            id={`${id}-${s.name}`}
            type="range"
            min={s.min}
            max={s.max}
            step={s.step ?? (s.max - s.min) / 100}
            value={params[s.name]}
            onChange={(e) => setParams((p) => ({ ...p, [s.name]: Number(e.target.value) }))}
          />
        </p>
      ))}
      <Caption text={widget.caption} />
    </figure>
  );
}
