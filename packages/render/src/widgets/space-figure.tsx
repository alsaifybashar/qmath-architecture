'use client';

import { useMemo, useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { SpaceWidget } from './registry.js';
import type { Pair } from './compute.js';
import { Caption } from './caption.js';
import { describeSpace, longest, WIDE } from './describe.js';
import { isZero, project, seenFrom, type Segment } from './linear.js';
import { Lines, Plane, Sides, type ArrowShape } from './plane.js';
import { Player, useStory } from './player.js';
import { digits, LINE, Slider, StepSlider, Values } from './plot.js';
import { common, faces, meeting, nearness, pieces, type Point, type Sheet } from './space.js';
import { keysOf, mix, mixAll, momentAt } from './story.js';

const VECTORS = ['qm-widget-vector', 'qm-widget-mark', 'qm-widget-curve-4', undefined, undefined];
const PLANES = ['qm-widget-vector', 'qm-widget-mark', 'qm-widget-shape'];

/** Vectors with what they span and one combination of them, or planes with what they share, in a picture of space that turns. */
export default function Space({ widget, locale }: { widget: SpaceWidget; locale: RenderLocale }) {
  const { range, sum, hideSpan } = widget;
  const m = renderMessages(locale);
  const says = widget.story ?? [];
  const story = useStory(says.length);
  const first = useMemo(
    () => ({ show: [...widget.vectors, ...widget.planes].map(({ name }) => name), weights: widget.weights ?? widget.vectors.map(() => 0), degrees: widget.degrees, equations: widget.planes.map(({ equation }) => equation), at: widget.vectors.map(({ at }) => at), complement: false }),
    [widget],
  );
  const keys = useMemo(() => keysOf<object, { show: readonly string[]; weights: readonly number[]; degrees: number; equations: readonly (readonly number[])[]; at: readonly Point[]; complement: boolean; span?: readonly string[] }>(first, widget.story ?? [], {}), [widget, first]);
  const [ownShow, setShow] = useState<readonly string[]>(first.show);
  const [ownWeights, setWeights] = useState<readonly number[]>(first.weights);
  const [ownDegrees, setDegrees] = useState(first.degrees);
  const [ownEquations, setEquations] = useState<readonly (readonly number[])[]>(first.equations);
  // What only the story moves stays where the student left it.
  const [left, setLeft] = useState(() => momentAt(keys, 0));
  const moment = story.isTold ? momentAt(keys, story.at) : undefined;
  const seen = moment ?? left;
  const vectors = widget.vectors.map(({ name }, i) => ({ name, at: mixAll(seen.from.at[i] ?? [], seen.to.at[i] ?? [], seen.part) }));
  const part = moment?.part ?? 1;
  const shownAfter = moment ? moment.to.show : ownShow;
  const shownBefore = moment ? moment.from.show : ownShow;
  /** How much of a vector or a plane is there, from 0 to 1. */
  const there = (name: string) => mix(Number(shownBefore.includes(name)), Number(shownAfter.includes(name)), part);
  /** What belongs to something that is not in the picture keeps its room. */
  const hiddenUnless = (name: string) => (shownAfter.includes(name) ? undefined : ({ visibility: 'hidden' } as const));
  const weights = moment ? mixAll(moment.from.weights, moment.to.weights, part) : ownWeights;
  const degrees = moment ? Math.round(mix(moment.from.degrees, moment.to.degrees, part)) : ownDegrees;
  const equations = moment ? moment.to.equations.map((to, i) => mixAll(moment.from.equations[i] ?? to, to, part)) : ownEquations;
  /** What the student changes starts from what they see. */
  const take = (next: { weights?: readonly number[]; degrees?: number; equations?: readonly (readonly number[])[] }) => {
    if (moment) {
      story.leave();
      setLeft(moment);
    }
    setShow(shownAfter);
    setWeights(next.weights ?? weights);
    setDegrees(next.degrees ?? degrees);
    setEquations(next.equations ?? equations);
  };
  const to = (v: Point): Pair => seenFrom(v, degrees);
  const sheets = equations.map(([a = 0, b = 0, c = 0, d = 0]): Sheet => ({ n: [a, b, c], d }));
  const planes = widget.planes.flatMap(({ name }, i) => (there(name) > 0 && sheets[i] ? [{ name, i, sheet: sheets[i] }] : []));
  const whole = planes.filter(({ name }) => there(name) === 1);
  const shared = whole.length === 3 ? common(whole.map(({ sheet }) => sheet)) : undefined;
  const basisOf = (shown: readonly string[]) => project([0, 0, 0], vectors.filter(({ name }) => shown.includes(name)).map(({ at }) => at)).basis;
  // The span grows with the vector that widens it, and shrinks when that one leaves.
  const [before, after] = [basisOf(seen.from.span ?? shownBefore), basisOf(seen.to.span ?? shownAfter)];
  const spanned = seen.to.span ? seen.part : part;
  const wide = after.length >= before.length || spanned === 1 ? after : before;
  const grown = after.length === before.length || spanned === 1 ? 1 : after.length > before.length ? spanned : 1 - spanned;
  const body = hideSpan ? [] : wide.map((q, i) => q.map((n) => n * (wide.length === 3 ? 0.6 : 0.8) * range * (i === wide.length - 1 ? grown : 1)));
  /** How much of the orthogonal complement is drawn, and its directions. */
  const across = mix(Number(seen.from.complement), Number(seen.to.complement), seen.part);
  const complement = across === 0 ? [] : project([0, 0, 0], [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((axis) => project(axis, after).rest)).basis;
  const crossing = complement.map((q) => q.map((n) => n * 0.8 * range * across));
  const steps = vectors.map(({ at }, i) => at.map((n) => n * (weights[i] ?? 0)));
  const ends = steps.reduce<Point[]>((all, step) => [...all, (all.at(-1) ?? []).map((n, i) => n + (step[i] ?? 0))], [[0, 0, 0]]);
  const hasSum = sum !== undefined && steps.some((step) => !isZero(step));
  const text = (format: typeof formatNumber, show = part < 1 ? [] : shownAfter) =>
    describeSpace({ vectors: vectors.filter(({ name }) => show.includes(name) || there(name) === 1), weights: sum === undefined ? undefined : weights, all: vectors, sum: sum ?? '', hideSpan: hideSpan || seen.to.span !== undefined, complement: across === 1 ? complement.length : undefined, planes: whole.map(({ name, i }) => ({ name, equation: equations[i] ?? [] })), range }, locale, format);
  const said = story.heard(text(sayNumber));
  const wideEquations = widget.planes.map(({ name }) => ({ name, equation: [WIDE, WIDE, WIDE, WIDE] }));
  const room = longest([describeSpace({ vectors: keys.some((key) => key.at !== first.at) ? vectors.map(({ name }) => ({ name, at: [WIDE, WIDE, WIDE] })) : vectors, weights: sum === undefined ? undefined : vectors.map(() => WIDE), all: vectors, sum: sum ?? '', hideSpan: hideSpan || widget.story?.every((step) => step.span) === true, complement: widget.story?.some((step) => step.complement) ? 1 : undefined, planes: wideEquations, range }, locale, formatNumber) + (widget.planes.length === 3 ? `\n${m.sharing.outside}` : '')]);
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((axis) => axis.map((n) => n * range));
  const arrows: ArrowShape[] = [
    ...(hasSum
      ? steps.flatMap((step, i) => (isZero(step) ? [] : [{ from: to(ends[i] ?? []), to: to(ends[i + 1] ?? []), className: VECTORS[i], isDashed: true }]))
      : []),
    // The way that a vector has come in this step.
    ...vectors.flatMap(({ at }, i) => (there(vectors[i]?.name ?? '') > 0 && String(seen.from.at[i]) !== String(seen.to.at[i]) ? [{ from: to(seen.from.at[i] ?? []), to: to(at), isDashed: true }] : [])),
    ...vectors.flatMap(({ name, at }, i) => (there(name) > 0 ? [{ name, to: to(at.map((n) => n * there(name))), className: VECTORS[i] }] : [])),
    ...(hasSum ? [{ name: sum, to: to(ends.at(-1) ?? []), className: 'qm-widget-shape' }] : []),
    ...axes.map((axis, i) => ({ name: 'xyz'.charAt(i), from: to(axis), to: to(axis) })),
  ];
  const limit = Math.max(3, ...keys.flatMap((key) => key.weights).map((n) => Math.ceil(Math.abs(n))));
  return (
    <figure className="qm-widget">
      <p>{widget.intro?.[locale] ?? (vectors.length > 0 ? m.spaceOf : m.planesOf)}</p>
      <Sides
        picture={
          <Plane extent={(vectors.length > 0 ? 1.2 : 1.5) * range} grid={0} locale={locale} label={said} arrows={arrows}>
            {(svg) => {
              const points = (at: readonly Point[]) => at.map((v) => svg(to(v)).join(',')).join(' ');
              return (
                <>
                  {axes.map((axis, i) => (
                    <polyline key={i} points={points([axis.map((n) => -n), axis])} {...LINE} className="qm-widget-axis" />
                  ))}
                  {crossing.length === 1 ? (
                    <g className="qm-widget-curve-4" strokeWidth={2.5}>
                      <Lines segments={[[to((crossing[0] ?? []).map((n) => -1.5 * n)), to((crossing[0] ?? []).map((n) => 1.5 * n))]]} svg={svg} />
                    </g>
                  ) : null}
                  {crossing.length === 2 ? <polygon points={points(faces(crossing)[0] ?? [])} fill="currentColor" fillOpacity={0.15} stroke="currentColor" className="qm-widget-curve-4" /> : null}
                  {body.length === 1 ? (
                    <g className="qm-widget-shape">
                      <Lines segments={[[to((body[0] ?? []).map((n) => -1.5 * n)), to((body[0] ?? []).map((n) => 1.5 * n))] as Segment]} svg={svg} />
                    </g>
                  ) : null}
                  {body.length > 1 ? faces(body).map((face, i) => <polygon key={i} points={points(face)} fill="currentColor" fillOpacity={body.length === 3 ? 0.06 : 0.15} stroke="currentColor" className="qm-widget-shape" />) : null}
                  {pieces(planes.map(({ sheet }) => sheet), range)
                    .map(({ plane, points: at }) => ({ plane: planes[plane], at, near: at.reduce((total, p) => total + nearness(p, degrees), 0) / at.length }))
                    .sort((a, b) => a.near - b.near)
                    .map(({ plane, at }, i) => (
                      <polygon key={i} points={points(at)} fill="currentColor" fillOpacity={0.35} opacity={there(plane?.name ?? '')} stroke="currentColor" strokeWidth={0.5} className={PLANES[plane?.i ?? 0]} />
                    ))}
                  {whole.flatMap((one, i) =>
                    whole.slice(i + 1).flatMap((two) => {
                      const line = meeting(one.sheet, two.sheet, range);
                      return line ? [<polyline key={`${one.name}${two.name}`} points={points(line)} strokeWidth={2.5} {...LINE} />] : [];
                    }),
                  )}
                  {shared?.kind === 'point' && shared.at.every((n) => Math.abs(n) <= range) ? <circle cx={svg(to(shared.at))[0]} cy={svg(to(shared.at))[1]} r={8} fill="currentColor" /> : null}
                </>
              );
            }}
          </Plane>
        }
        result={
          <>
            <Values seen={text(formatNumber)} said={said} room={room} />
            {planes.length === 0 ? null : (
              <ul className="qm-widget-legend">
                {widget.planes.map(({ name }, i) => (
                  <li key={name} className={PLANES[i]} style={hiddenUnless(name)}>
                    <svg className="qm-widget-key" aria-hidden="true">
                      <rect x={2} y={0} width={44} height={12} rx={3} fill="currentColor" fillOpacity={0.5} />
                    </svg>
                    <span>{name}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        }
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        <div className="qm-widget-sliders">
          <StepSlider name={m.rotate} text={`${degrees}°`} room="359°" min={0} max={359} step={1} value={degrees} onChange={(value) => take({ degrees: value })} />
          {sum === undefined ? null : vectors.map(({ name }, i) => <div key={name} style={{ display: 'contents', ...hiddenUnless(name) }}><Slider name={`c${digits(i + 1)}`} locale={locale} min={-limit} max={limit} value={weights[i] ?? 0} onChange={(value) => take({ weights: weights.map((old, j) => (i === j ? value : old)) })} /></div>)}
          {widget.planes.map(({ name }, i) => (
            <div key={name} style={{ display: 'contents', ...hiddenUnless(name) }}><Slider name={`d${digits(i + 1)}`} locale={locale} min={-range} max={range} value={equations[i]?.[3] ?? 0} onChange={(value) => take({ equations: equations.map((old, j) => (i === j ? [...old.slice(0, 3), value] : old)) })} /></div>
          ))}
        </div>
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
