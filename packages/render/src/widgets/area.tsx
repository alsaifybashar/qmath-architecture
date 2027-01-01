'use client';

import { useMemo, useState } from 'react';
import { compile } from '../expr.js';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { AreaWidget } from './registry.js';
import { midpointSum, PLOT, plotPath } from './compute.js';
import { describeArea, roomFor } from './describe.js';
import { Caption } from './caption.js';
import { LINE, Plot, Slider, StepSlider, Values } from './plot.js';

/** The area under y = f(x) between two limits the student moves, approximated by rectangles. */
export default function Area({ widget, locale }: { widget: AreaWidget; locale: RenderLocale }) {
  const m = renderMessages(locale);
  const { fn, xMin, xMax } = widget;
  const f = useMemo(() => compile(fn, ['x']), [fn]);
  const plot = useMemo(() => plotPath(f, xMin, xMax, {}, [0]), [f, xMin, xMax]);
  const [from, setFrom] = useState(widget.from ?? xMin);
  const [to, setTo] = useState(widget.to ?? xMax);
  const [n, setN] = useState(widget.rectangles);
  const { bars } = midpointSum(f, from, to, n);
  const values = (format: typeof formatNumber) => describeArea(f, from, to, n, locale, format);
  const { sx, sy } = plot;
  const width = sx(to) - sx(from);
  return (
    <figure className="qm-widget">
      <Plot
        plot={plot}
        xMin={xMin}
        xMax={xMax}
        label={`${m.graphOf(fn)}. ${values(sayNumber)}`}
        locale={locale}
        lines={
          <>
            {bars.map(({ x, height }, i) =>
              Number.isFinite(height) ? (
                <rect key={i} x={sx(x)} y={Math.min(sy(0), sy(height))} width={width / n} height={Math.abs(sy(height) - sy(0))} fill="currentColor" fillOpacity={0.2} stroke="currentColor" className="qm-widget-shape" />
              ) : null,
            )}
            {[from, to].map((x, i) => (
              <line key={i} x1={sx(x)} x2={sx(x)} y1={0} y2={PLOT.height} strokeDasharray="6 4" {...LINE} />
            ))}
          </>
        }
      />
      <div className="qm-widget-sliders">
        <Slider name={m.from} locale={locale} min={xMin} max={xMax} value={from} onChange={(x) => setFrom(Math.min(x, to))} />
        <Slider name={m.to} locale={locale} min={xMin} max={xMax} value={to} onChange={(x) => setTo(Math.max(x, from))} />
        <StepSlider name={m.rectangles} text={String(n)} room="100" min={1} max={100} step={1} value={n} onChange={setN} />
      </div>
      <Values seen={values(formatNumber)} said={values(sayNumber)} room={roomFor.area(locale)} />
      <Caption text={widget.caption} />
    </figure>
  );
}
