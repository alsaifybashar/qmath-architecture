'use client';

import { useMemo, useState } from 'react';
import { compile, compileExact } from '../expr.js';
import { formatNumber, renderMessages, type RenderLocale } from '../messages.js';
import { curveNames, type GraphWidget } from './registry.js';
import { PLOT, plotPaths } from './compute.js';
import { describeValues } from './describe.js';
import { CURVES, Legend, LINE, Plot, Slider, StepSlider } from './plot.js';
import { Caption } from './caption.js';

/**
 * y = f(x), alone or with up to three more curves, with optional parameter sliders and a point that reads the values;
 * recomputed in the browser on every slider move (FR-LRN-02).
 */
export default function Graph({ widget, locale }: { widget: GraphWidget; locale: RenderLocale }) {
  const sliders = useMemo(() => widget.sliders ?? [], [widget]);
  const [fs, exact] = useMemo(() => {
    const variables = ['x', ...sliders.map((s) => s.name)];
    const formulas = [widget, ...(widget.curves ?? [])].map(({ fn }) => fn);
    return [formulas.map((fn) => compile(fn, variables)), formulas.map((fn) => compileExact(fn, variables))];
  }, [widget, sliders]);
  const [params, setParams] = useState(() => Object.fromEntries(sliders.map((s) => [s.name, s.value ?? s.min])));
  const [x, setX] = useState(widget.at);
  const { xMin, xMax } = widget;
  const { paths: [d = '', ...more], ...box } = useMemo(() => plotPaths(fs, xMin, xMax, params), [fs, xMin, xMax, params]);
  const m = renderMessages(locale);
  const names = curveNames(widget);
  const isPlain = names.length === 1 && x === undefined;
  const title = names.length === 1 ? m.graphOf(widget.fn) : m.graphsOf(names.join('; '));
  const values = x === undefined ? [] : exact.map((f) => f({ ...params, x }));
  const inside = (y: number) => Math.abs(box.sy(y) - PLOT.height / 2) < PLOT.height / 2 + 1;
  const text = x === undefined ? undefined : describeValues(x, names.map((name, i) => ({ name, y: values[i] })), inside, locale);
  return (
    <figure className="qm-widget">
      <Plot plot={{ d, ...box }} xMin={xMin} xMax={xMax} label={text === undefined ? title : `${title}. ${text}`} locale={locale}>
        {more.map((path, i) => (
          <path key={i} d={path} strokeWidth={2} {...LINE} {...CURVES[i + 1]} />
        ))}
        {values.map((y, i) => (x === undefined || y === undefined ? null : <Mark key={i} x={box.sx(x)} y={box.sy(y)} inside={inside(y)} className={CURVES[i]?.className} />))}
      </Plot>
      {more.length > 0 ? <Legend names={names} /> : null}
      {sliders.map((s) => (
        <StepSlider
          key={s.name}
          name={s.name}
          text={isPlain ? String(params[s.name]) : formatNumber(params[s.name] ?? s.min, locale, 0)}
          min={s.min}
          max={s.max}
          step={s.step ?? (s.max - s.min) / 100}
          value={params[s.name] ?? s.min}
          onChange={(value) => setParams((p) => ({ ...p, [s.name]: value }))}
        />
      ))}
      {x === undefined ? null : <Slider name="x" text={formatNumber(x, locale, 0)} min={xMin} max={xMax} value={x} onChange={setX} />}
      {text === undefined ? null : <output className="qm-widget-values">{text}</output>}
      <Caption text={widget.caption} />
    </figure>
  );
}

/** A dot on the curve, or an arrowhead at the edge that the value lies beyond. */
function Mark({ x, y, inside, className }: { x: number; y: number; inside: boolean; className: string | undefined }) {
  if (inside) return <circle cx={x} cy={y} r={8} fill="currentColor" className={className} />;
  const [tip, base] = y < 0 ? [-8, 8] : [PLOT.height + 8, PLOT.height - 8];
  return <path d={`M${x} ${tip}L${x - 9} ${base}H${x + 9}Z`} fill="currentColor" className={className} />;
}
