'use client';

import { useMemo, useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { OrbitWidget } from './registry.js';
import type { Matrix, Pair } from './compute.js';
import { describeOrbit, roomFor } from './describe.js';
import { eigen, seenFrom, through } from './linear.js';
import { Caption } from './caption.js';
import { at, curve, hasCurves } from './orbit.js';
import { Lines, MatrixNumbers, Plane, Sides, type ArrowShape } from './plane.js';
import { Player, useStory } from './player.js';
import { digits, LINE, StepSlider, Values } from './plot.js';
import { keysOf, mix, mixAll, momentAt } from './story.js';

/** Starts of the curves behind the path: around the origin, at angles that are on no eigenvector of the book's matrices. */
const AROUND = Array.from({ length: 16 }, (_, i): Pair => [Math.cos((i * Math.PI) / 8 + 0.2), Math.sin((i * Math.PI) / 8 + 0.2)]);

/** x₀, Ax₀, A²x₀ … as a path, on the curves that all starts follow. With `third` a third coordinate, which each step multiplies by that number, in a picture that turns. */
export default function Orbit({ widget, locale }: { widget: OrbitWidget; locale: RenderLocale }) {
  const { range, third = 1, steps, degrees: firstDegrees = 330 } = widget;
  const isSpace = widget.third !== undefined;
  const [ownMatrix, setMatrix] = useState<Matrix>(widget.matrix);
  const [ownStart, setStart] = useState<readonly number[]>(widget.start);
  const [ownK, setK] = useState(widget.story ? 0 : Math.ceil(steps / 2));
  const [ownDegrees, setDegrees] = useState(firstDegrees);
  const says = widget.story ?? [];
  const story = useStory(says.length);
  const keys = useMemo(() => keysOf<object, { k: number; start: readonly number[]; degrees: number }>({ k: 0, start: widget.start, degrees: firstDegrees }, widget.story ?? [], {}), [widget, firstDegrees]);
  const moment = story.isTold ? momentAt(keys, story.at) : undefined;
  const matrix = moment ? widget.matrix : ownMatrix;
  const start = moment ? mixAll(moment.from.start, moment.to.start, moment.part) : ownStart;
  const t = moment ? mix(moment.from.k, moment.to.k, moment.part) : ownK;
  const degrees = moment ? Math.round(mix(moment.from.degrees, moment.to.degrees, moment.part)) : ownDegrees;
  const k = Math.floor(t + 1e-9);
  const isBetween = t - k > 1e-9;
  const m = renderMessages(locale);
  /** What the student changes starts from what they see, at a whole step. */
  const take = () => {
    if (!story.isTold) return;
    story.leave();
    setMatrix(matrix);
    setStart(start);
    setK(k);
    setDegrees(degrees);
  };
  const to = (point: readonly number[]): Pair => (isSpace ? seenFrom(point, degrees) : [point[0] ?? 0, point[1] ?? 0]);
  const points = Array.from({ length: k + 1 }, (_, i) => at(matrix, third, start, i));
  const now = at(matrix, third, start, t);
  const text = (format: typeof formatNumber) => describeOrbit(matrix, widget.third, points[k] ?? start, k, range, locale, format);
  const said = story.heard(text(sayNumber));
  const field = useMemo(() => {
    if (widget.third === undefined) return AROUND.map(([x, y]) => curve(matrix, third, [0.45 * range * x, 0.45 * range * y], range));
    // In space only the way forward, and few curves, or nothing can be told from the rest. Two that turn cover as much as four that do not.
    const starts = AROUND.filter((_, i) => i % (eigen(matrix).values.length === 0 ? 8 : 4) === 0).flatMap(([x, y]) => [0, 0.08 * range].map((z) => [0.8 * range * x, 0.8 * range * y, z]));
    return starts.map((from) => curve(matrix, third, from, range, true));
  }, [matrix, third, range, widget.third]);
  const lines = useMemo(() => (isSpace ? [] : eigen(matrix).lines), [matrix, isSpace]);
  // The path between two steps, fine enough to look like the curve it is.
  const path = Array.from({ length: Math.ceil(10 * t) + 1 }, (_, i) => at(matrix, third, start, Math.min(t, i / 10)));
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((axis) => axis.map((n) => n * range));
  const arrows: ArrowShape[] = [
    { name: 'x₀', to: to(start), className: 'qm-widget-vector' },
    ...(t > 0 ? [{ ...(isBetween ? {} : { name: `x${digits(k)}` }), to: to(now), className: 'qm-widget-mark' }] : []),
    ...(isSpace ? axes.map((axis, i) => ({ name: `c${digits(i + 1)}`, from: to(axis), to: to(axis) })) : []),
  ];
  return (
    <figure className="qm-widget">
      <p>{widget.intro?.[locale] ?? (isSpace ? m.orbitInSpace : `${m.orbitOf}${hasCurves(matrix) ? ` ${m.orbitCurves}` : ''}${widget.fixedVectors ? '' : ` ${m.orbitMove}`}`)}</p>
      <Sides
        picture={
          <Plane
            extent={isSpace ? 1.3 * range : range}
            {...(isSpace ? { grid: 0 } : {})}
            locale={locale}
            label={said}
            arrows={arrows}
            handles={isSpace || widget.fixedVectors ? [] : [{ name: 'x₀', at: to(start), onMove: (point) => (take(), setStart(point)) }]}
          >
            {(svg) => {
              const line = (curve: readonly (readonly number[])[]) => curve.map((p) => svg(to(p)).join(',')).join(' ');
              return (
                <>
                  {isSpace ? axes.map((axis, i) => <polyline key={i} points={line([axis.map((n) => -n), axis])} {...LINE} className="qm-widget-axis" />) : null}
                  <g className="qm-widget-moved">
                    {field.map((curve, i) => (
                      <polyline key={i} points={line(curve)} {...LINE} />
                    ))}
                  </g>
                  <g className="qm-widget-shape" strokeDasharray="2 6">
                    <Lines segments={lines.map((along) => through([0, 0], along, range))} svg={svg} />
                  </g>
                  <polyline points={line(path)} strokeWidth={2.5} {...LINE} className="qm-widget-mark" />
                  {points.map((point, i) => {
                    const [cx, cy] = svg(to(point));
                    return <circle key={i} cx={cx} cy={cy} r={5} fill="currentColor" className="qm-widget-mark" />;
                  })}
                </>
              );
            }}
          </Plane>
        }
        result={
          <>
            <Values seen={text(formatNumber)} said={said} room={roomFor.orbit(start.length, locale)} />
            {isSpace ? null : <MatrixNumbers matrix={matrix} ready={widget.matrices} isFixed locale={locale} onChange={(next) => (take(), setMatrix(next))} />}
          </>
        }
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        <StepSlider name="k" text={formatNumber(k, locale)} room="88" min={0} max={steps} step={1} value={k} onChange={(value) => (take(), setK(value))} />
        {isSpace ? <StepSlider name={m.rotate} text={`${degrees}°`} room="359°" min={0} max={359} step={1} value={degrees} onChange={(value) => (take(), setDegrees(value))} /> : null}
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
