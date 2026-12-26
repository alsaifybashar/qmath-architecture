'use client';

import { useMemo, useState } from 'react';
import { compile } from '../expr.js';
import { formatNumber, renderMessages, type RenderLocale } from '../messages.js';
import type { TangentWidget } from './registry.js';
import { PLOT, plotPath, slopeAt } from './compute.js';
import { describeTangent } from './describe.js';
import { Caption } from './caption.js';
import { LINE, Plot, Slider } from './plot.js';

/** y = f(x) with a point the student moves along the curve, the tangent there and its slope. */
export default function Tangent({ widget, locale }: { widget: TangentWidget; locale: RenderLocale }) {
  const { fn, xMin, xMax } = widget;
  const f = useMemo(() => compile(fn, ['x']), [fn]);
  const [x, setX] = useState(widget.at ?? (xMin + xMax) / 2);
  const y = f({ x });
  const plot = useMemo(() => plotPath(f, xMin, xMax, {}, [y]), [f, xMin, xMax, y]);
  const slope = slopeAt(f, x, xMax - xMin);
  const text = describeTangent([x, y], slope, locale);
  const [px, py] = [plot.sx(x), plot.sy(y)];
  // One unit of x along the tangent, in SVG units, stretched to cross the whole box.
  const [dx, dy] = [plot.sx(x + 1) - px, plot.sy(y + (slope ?? 0)) - py];
  const reach = (2 * PLOT.width) / Math.hypot(dx, dy);
  return (
    <figure className="qm-widget">
      <Plot plot={plot} xMin={xMin} xMax={xMax} label={`${renderMessages(locale).graphOf(fn)}. ${text}`} locale={locale}>
        {slope === undefined ? null : (
          <line x1={px - dx * reach} y1={py - dy * reach} x2={px + dx * reach} y2={py + dy * reach} strokeWidth={2} {...LINE} className="qm-widget-mark" />
        )}
        {Number.isFinite(py) ? <circle cx={px} cy={py} r={8} fill="currentColor" /> : null}
      </Plot>
      <Slider name="x" text={formatNumber(x, locale)} min={xMin} max={xMax} value={x} onChange={setX} />
      <output className="qm-widget-values">{text}</output>
      <Caption text={widget.caption} />
    </figure>
  );
}
