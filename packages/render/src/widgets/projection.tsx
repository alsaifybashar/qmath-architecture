'use client';

import { useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { ProjectionWidget } from './registry.js';
import type { Pair } from './compute.js';
import { describeProjection } from './describe.js';
import { openView, project, seenFrom } from './linear.js';
import { Caption } from './caption.js';
import { Arrow, Lines, Plane } from './plane.js';
import { LINE, Slider, StepSlider, Values } from './plot.js';
import { useRun } from './use-run.js';

type Vector = readonly number[];

/** b, its projection p onto the span of the vectors a, and the rest b − p with its right angle; in space, the picture turns. */
export default function Projection({ widget, locale }: { widget: ProjectionWidget; locale: RenderLocale }) {
  const [b, setB] = useState<Vector>(widget.vector);
  const [onto, setOnto] = useState<Vector[]>(widget.onto);
  const [degrees, setDegrees] = useState(() => openView(project(widget.vector, widget.onto).basis));
  const { isRunning, start, stop } = useRun();
  const m = renderMessages(locale);
  const { range, fixedVectors } = widget;
  const isSpace = b.length === 3;
  const { basis, p, rest } = project(b, onto);
  const said = describeProjection(b, onto, locale, sayNumber);
  const label = `${m.projectionOf[basis.length === 2 ? 'plane' : 'line']} ${said}`;
  const names = onto.length === 1 ? ['a'] : ['a₁', 'a₂'];
  const height = Math.hypot(...rest);
  const flat = Math.hypot(...p);
  // The mark of the right angle needs room, and a direction in the span: that of p, or the first one there is.
  const side = Math.min(range / 14, height / 2);
  const inward = flat > side ? p.map((n) => -n / flat) : (basis[0] ?? []);
  const corner = height === 0 || inward.length === 0 ? [] : [[1, 0], [1, 1], [0, 1]].map(([s = 0, t = 0]) => p.map((n, i) => n + side * (s * (inward[i] ?? 0) + (t * (rest[i] ?? 0)) / height)));

  /** The same picture from the side for a plane and turned for space; `to` puts a point on the paper. */
  const drawing = (to: (v: Vector) => Pair, svg: (point: Pair) => Pair) => (
    <>
      {basis.length === 1 ? (
        <g className="qm-widget-shape">
          <Lines segments={[[-4, 4].map((far) => to((basis[0] ?? []).map((n) => far * range * n))) as [Pair, Pair]]} svg={svg} />
        </g>
      ) : null}
      {onto.map((a, i) => (
        <Arrow key={i} to={to(a)} svg={svg} className="qm-widget-mark" />
      ))}
      <Arrow from={to(p)} to={to(b)} svg={svg} isDashed />
      <polyline points={corner.map((v) => svg(to(v)).join(',')).join(' ')} {...LINE} />
      <Arrow to={to(p)} svg={svg} className="qm-widget-shape" />
      <Arrow to={to(b)} svg={svg} className="qm-widget-vector" />
    </>
  );
  const tips = (to: (v: Vector) => Pair) => [
    { name: 'b', at: to(b), className: 'qm-widget-vector' },
    { name: 'p', at: to(p), className: 'qm-widget-shape' },
    ...onto.map((a, i) => ({ name: names[i] ?? '', at: to(a), className: 'qm-widget-mark' })),
  ];
  const flatPoint = ([x = 0, y = 0]: Vector): Pair => [x, y];
  const spacePoint = (v: Vector) => seenFrom(v, degrees);
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((axis) => axis.map((n) => n * range));
  const [q = [], r = []] = basis;
  const sheet = basis.length < 2 ? [] : [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([s = 0, t = 0]) => q.map((n, i) => range * (s * n + t * (r[i] ?? 0))));
  return (
    <figure className="qm-widget">
      {isSpace ? (
        <>
          <Plane
            extent={1.6 * range}
            grid={0}
            locale={locale}
            label={label}
            tips={[...tips(spacePoint), ...axes.map((axis, i) => ({ name: 'xyz'.charAt(i), at: spacePoint(axis) }))]}
          >
            {(svg) => (
              <>
                {axes.map((axis, i) => (
                  <polyline key={i} points={[axis.map((n) => -n), axis].map((v) => svg(spacePoint(v)).join(',')).join(' ')} {...LINE} className="qm-widget-axis" />
                ))}
                <polygon points={sheet.map((v) => svg(spacePoint(v)).join(',')).join(' ')} fill="currentColor" fillOpacity={0.15} stroke="currentColor" className="qm-widget-shape" />
                {drawing(spacePoint, svg)}
              </>
            )}
          </Plane>
          <StepSlider name={m.rotate} text={`${degrees}°`} min={0} max={359} step={1} value={degrees} onChange={(value) => (stop(), setDegrees(value))} />
          <p className="qm-widget-control">
            <button
              type="button"
              onClick={() => (isRunning ? stop() : start((done) => setDegrees(Math.round(degrees + 360 * done) % 360), () => setDegrees((degrees + 15) % 360)))}
            >
              {isRunning ? m.pause : m.turnPicture}
            </button>
          </p>
          {fixedVectors
            ? null
            : b.map((n, i) => <Slider key={i} name={`b${'₁₂₃'.charAt(i)}`} locale={locale} min={-range} max={range} value={n} onChange={(value) => setB(b.map((old, j) => (i === j ? value : old)))} />)}
        </>
      ) : (
        <Plane
          extent={range}
          locale={locale}
          label={label}
          tips={tips(flatPoint)}
          handles={fixedVectors ? [] : [{ name: 'b', at: flatPoint(b), onMove: setB }, { name: 'a', at: flatPoint(onto[0] ?? []), onMove: (to) => setOnto([to]) }]}
        >
          {(svg) => drawing(flatPoint, svg)}
        </Plane>
      )}
      <Values seen={describeProjection(b, onto, locale, formatNumber)} said={said} />
      <Caption text={widget.caption} />
    </figure>
  );
}
