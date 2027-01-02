'use client';

import { useMemo, useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { NetworkWidget } from './registry.js';
import type { Pair } from './compute.js';
import { describeNetwork, longest } from './describe.js';
import { Caption } from './caption.js';
import { alongWay, chain, googleMatrix, wayBetween } from './orbit.js';
import { Sides } from './plane.js';
import { Player, useStory } from './player.js';
import { LINE, StepSlider, Values } from './plot.js';
import { keysOf, mix, momentAt } from './story.js';

const HALF = 190;
/** In a movement over more steps than this the eye cannot follow what goes where, so only the circles change. */
const FOLLOWED = 3;
/** The circle of a place grows with its share, on top of the room for its name. */
const radius = (share: number) => 15 + 33 * Math.sqrt(Math.max(0, share));

/** Places that pass on what they have: in each step every place sends its whole amount along its links, as the columns of the matrix say. */
export default function Network({ widget, locale }: { widget: NetworkWidget; locale: RenderLocale }) {
  const { names, steps } = widget;
  const [ownK, setK] = useState(0);
  const says = widget.story ?? [];
  const story = useStory(says.length);
  const keys = useMemo(() => keysOf({ k: 0 }, widget.story ?? [], {}), [widget]);
  const moment = story.isTold ? momentAt(keys, story.at) : undefined;
  const t = moment ? mix(moment.from.k, moment.to.k, moment.part) : ownK;
  const k = Math.floor(t + 1e-9);
  const part = t - k > 1e-9 ? t - k : 0;
  const matrix = useMemo(() => widget.matrix ?? googleMatrix(widget.links ?? []), [widget]);
  const states = useMemo(() => chain(matrix, widget.start, steps + 1), [matrix, widget, steps]);
  const total = widget.start.reduce((sum, n) => sum + n, 0);
  const share = (i: number, j: number) => matrix[i]?.[j] ?? 0;
  const state = states[k] ?? [];
  const m = renderMessages(locale);
  const text = (format: typeof formatNumber, at = k) => describeNetwork(names, states[at] ?? [], states[at + 1] ?? [], at, locale, format);
  const said = story.heard(text(sayNumber));
  const room = useMemo(() => longest(states.slice(0, -1).map((now, i) => describeNetwork(names, now, states[i + 1] ?? [], i, locale, formatNumber))), [states, names, locale]);
  // The loops of a matrix need room on the outside.
  const far = widget.matrix ? 100 : 145;
  // Clockwise from the top; two places stand beside each other.
  const placeOf = (i: number): Pair => {
    const angle = (2 * Math.PI * i) / names.length - (names.length === 2 ? Math.PI : Math.PI / 2);
    return [far * Math.cos(angle), far * Math.sin(angle)];
  };
  const size = (i: number) => radius(mix(state[i] ?? 0, part === 0 ? (state[i] ?? 0) : (states[k + 1]?.[i] ?? 0), part) / total);
  const places = names.map((_, i) => placeOf(i));
  /** A loop stands on the outside. */
  const wayOf = (j: number, i: number): [Pair, Pair, Pair, Pair] => {
    if (i !== j) return wayBetween(places, j, i);
    const from = placeOf(i);
    const [x, y] = [from[0] / far, from[1] / far];
    const [high, wide] = [(size(i) + 34) / 0.75, size(i) + 12];
    const out = (side: number): Pair => [from[0] + high * x - side * wide * y, from[1] + high * y + side * wide * x];
    return [from, out(-1), out(1), from];
  };
  const links = names.flatMap((_, j) => names.flatMap((_, i) => (share(i, j) > 0 ? [{ i, j, way: wayOf(j, i) }] : [])));
  return (
    <figure className="qm-widget">
      <p>{widget.intro?.[locale] ?? m.networkOf}</p>
      <Sides
        picture={
          <div className="qm-widget-stage">
            <svg viewBox={`${-HALF - 22} ${-HALF - 22} ${2 * HALF + 44} ${2 * HALF + 44}`} role="img" aria-label={said} className="qm-widget-plane">
              {links.map(({ i, j, way }) => {
                // The head stands where the curve meets the circle.
                let end = 1;
                const centre = placeOf(i);
                while (end > 0.5 && Math.hypot(alongWay(way, end)[0] - centre[0], alongWay(way, end)[1] - centre[1]) < size(i) + 5) end -= 0.01;
                const [tip, before] = [alongWay(way, end), alongWay(way, end - 0.04)];
                const length = Math.hypot(tip[0] - before[0], tip[1] - before[1]);
                const [x, y] = [(tip[0] - before[0]) / length, (tip[1] - before[1]) / length];
                const head: Pair[] = [tip, [tip[0] - 13 * x - 6 * y, tip[1] - 13 * y + 6 * x], [tip[0] - 13 * x + 6 * y, tip[1] - 13 * y - 6 * x]];
                const label = alongWay(way, i === j ? 0.5 : 0.42);
                return (
                  <g key={`${j} ${i}`}>
                    <polyline points={Array.from({ length: 31 }, (_, s) => alongWay(way, (s / 30) * end).join(',')).join(' ')} strokeWidth={2} {...LINE} className="qm-widget-axis" />
                    <polygon points={head.join(' ')} className="qm-widget-link" />
                    {widget.matrix ? (
                      <text x={label[0]} y={label[1]} dy="0.35em" textAnchor="middle" className="qm-widget-number">
                        {formatNumber(share(i, j), locale)}
                      </text>
                    ) : null}
                  </g>
                );
              })}
              {part === 0 || (moment && moment.to.k - moment.from.k > FOLLOWED)
                ? null
                : links.map(({ i, j, way }) => {
                    const [x, y] = alongWay(way, part);
                    return <circle key={`${j} ${i}`} cx={x} cy={y} r={20 * Math.sqrt(((state[j] ?? 0) * share(i, j)) / total)} fill="currentColor" className="qm-widget-mark" />;
                  })}
              {names.map((name, i) => {
                const [x, y] = placeOf(i);
                return (
                  <g key={name} className="qm-widget-node">
                    <circle cx={x} cy={y} r={size(i)} strokeWidth={2} />
                    <text x={x} y={y} dy="0.35em" textAnchor="middle">
                      {name}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        }
        result={<Values seen={text(formatNumber)} said={said} room={room} />}
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        <StepSlider name="k" text={formatNumber(k, locale)} room="88" min={0} max={steps} step={1} value={k} onChange={(value) => (story.isTold && story.leave(), setK(value))} />
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
