'use client';

import { useMemo, useState } from 'react';
import { compile, compileExact } from '../expr.js';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { TangentWidget } from './registry.js';
import { compileSecant, PLOT, plotPath, sliderStops, slopeAt } from './compute.js';
import { describeSecant, describeTangent, roomFor } from './describe.js';
import { Caption } from './caption.js';
import { CURVES, Legend, LINE, Mark, Plot, Slider, Values } from './plot.js';

/**
 * y = f(x) with a point the student moves along the curve, the tangent there and its slope. With `h` also a second point
 * at x + h and the secant through both, whose slope approaches that of the tangent as h goes to 0.
 */
export default function Tangent({ widget, locale }: { widget: TangentWidget; locale: RenderLocale }) {
  const { fn, xMin, xMax } = widget;
  const f = useMemo(() => compile(fn, ['x']), [fn]);
  const withSecant = useMemo(() => (widget.h === undefined ? undefined : { value: compileExact(fn, ['x']), at: compileSecant(fn) }), [fn, widget.h]);
  const [x, setX] = useState(widget.at ?? (xMin + xMax) / 2);
  const [h, setH] = useState(widget.h ?? 0);
  // The secant is exact about where the curve has no value, so the point beside it must be too.
  const y = withSecant ? (withSecant.value({ x }) ?? NaN) : f({ x });
  const plot = useMemo(() => plotPath(f, xMin, xMax, {}, [y]), [f, xMin, xMax, y]);
  // Beside a pole the height follows the point.
  const isMoving = useMemo(() => {
    const [first, all] = [plotPath(f, xMin, xMax, {}), plotPath(f, xMin, xMax, {}, sliderStops(xMin, xMax, xMin).map((x) => f({ x })))];
    return all.yMin < first.yMin || all.yMax > first.yMax;
  }, [f, xMin, xMax]);
  const slope = Number.isFinite(y) ? slopeAt(f, x, xMax - xMin) : undefined;
  const secant = withSecant?.at(x, h, xMin, xMax);
  const m = renderMessages(locale);
  const values = (format: typeof formatNumber) => [describeTangent([x, y], slope, locale, format), ...(secant ? [describeSecant(h, secant, locale, format)] : [])].join('\n');
  const [px, py] = [plot.sx(x), plot.sy(y)];
  /** The line through the point with this slope, long enough to cross the whole box. */
  const line = (slope: number) => {
    // One unit of x along the line, in SVG units.
    const [dx, dy] = [plot.sx(x + 1) - px, plot.sy(y + slope) - py];
    const reach = (2 * PLOT.width) / Math.hypot(dx, dy);
    return { x1: px - dx * reach, y1: py - dy * reach, x2: px + dx * reach, y2: py + dy * reach, strokeWidth: 2.5, ...LINE };
  };
  return (
    <figure className="qm-widget">
      <Plot
        plot={plot}
        xMin={xMin}
        xMax={xMax}
        isMoving={isMoving}
        label={`${m.graphOf(fn)}. ${values(sayNumber)}`}
        locale={locale}
        lines={
          <>
            {slope === undefined ? null : <line {...line(slope)} {...(secant ? CURVES[1] : { className: 'qm-widget-mark' })} />}
            {secant && 'slope' in secant ? <line {...line(secant.slope)} {...CURVES[2]} /> : null}
          </>
        }
      >
        {secant && 'slope' in secant ? <Mark x={plot.sx(secant.x)} y={plot.sy(secant.y)} className={CURVES[2]?.className} hollow /> : null}
        {Number.isFinite(py) ? <circle cx={px} cy={py} r={8} fill="currentColor" /> : null}
      </Plot>
      {secant ? <Legend names={[`y = ${fn}`, m.tangent, m.secant]} /> : null}
      <div className="qm-widget-sliders">
        <Slider name="x" locale={locale} min={xMin} max={xMax} value={x} onChange={setX} />
        {widget.h === undefined ? null : <Slider name="h" locale={locale} noise={0} min={-Math.abs(widget.h)} max={Math.abs(widget.h)} value={h} onChange={setH} />}
      </div>
      <Values seen={values(formatNumber)} said={values(sayNumber)} room={roomFor.tangent(widget.h !== undefined, locale)} />
      <Caption text={widget.caption} />
    </figure>
  );
}
