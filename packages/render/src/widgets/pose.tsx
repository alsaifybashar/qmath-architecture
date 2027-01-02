'use client';

import { useMemo, useState } from 'react';
import { renderInline } from '../markdown.js';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { PoseWidget } from './registry.js';
import type { Matrix, Pair } from './compute.js';
import { Caption } from './caption.js';
import { describePose, equals } from './describe.js';
import { Plane, Sides } from './plane.js';
import { Player, useStory } from './player.js';
import { LINE, Slider, Values } from './plot.js';
import { keysOf, mix, momentAt, moveMatrix } from './story.js';

type Move = PoseWidget['move'];
/** The character of the book: its legs, its body, its arms and its head. */
const CHARACTER: readonly Pair[][] = [
  [[-0.5, 0], [0, 0.5], [0.5, 0]],
  [[0, 0.5], [0, 1.5]],
  [[-0.5, 0.5], [0.5, 1.5]],
  Array.from({ length: 33 }, (_, i): Pair => [0.25 * Math.cos((i * Math.PI) / 16), 2 + 0.5 * Math.sin((i * Math.PI) / 16)]),
];
const linear = ([[a, b], [d, e]]: Move): Matrix => [[a, b], [d, e]];

/** A character in the plane z = 1, moved by a 3×3 matrix with the last row 0, 0, 1. */
export default function Pose({ widget, locale }: { widget: PoseWidget; locale: RenderLocale }) {
  const m = renderMessages(locale);
  const [own, setMove] = useState<Move>(widget.move);
  const says = widget.story ?? [];
  const story = useStory(says.length);
  const keys = useMemo(() => keysOf<object, { move: Move }>({ move: widget.move }, widget.story ?? [], {}), [widget]);
  const moment = story.isTold ? momentAt(keys, story.at) : undefined;
  const between = (from: Move, to: Move, part: number): Move => {
    if (part === 1) return to;
    const [[a, b], [d, e]] = moveMatrix(linear(from), linear(to), part);
    return [[a, b, mix(from[0][2], to[0][2], part)], [d, e, mix(from[1][2], to[1][2], part)]];
  };
  const move = moment ? between(moment.from.move, moment.to.move, moment.part) : own;
  const [[a, b, c], [d, e, f]] = move;
  const at = ([x, y]: Pair): Pair => [a * x + b * y + c, d * x + e * y + f];
  const text = (format: typeof formatNumber) => describePose(at([0, 0]), at([0, 2]), locale, format);
  const said = story.heard(text(sayNumber));
  const limit = Math.max(3, ...keys.flatMap((key) => key.move.flat()).map((n) => Math.ceil(Math.abs(n))));
  const change = (k: number, value: number) => {
    if (story.isTold) story.leave();
    const next = move.flat().map((old, i) => (i === k ? value : old)) as [number, number, number, number, number, number];
    setMove([[next[0], next[1], next[2]], [next[3], next[4], next[5]]]);
  };
  const tex = [...move, [0, 0, 1]].map((row) => row.map((n) => formatNumber(n, locale).replace(',', '{,}')).join(' & ')).join(' \\\\ ');
  return (
    <figure className="qm-widget">
      <p>{widget.intro?.[locale] ?? m.poseOf}</p>
      <Sides
        picture={
          <Plane extent={widget.range} locale={locale} label={said} arrows={[]}>
            {(svg) =>
              [(point: Pair) => point, at].map((where, i) => (
                <g key={i} className={i === 0 ? undefined : 'qm-widget-shape'} strokeWidth={i === 0 ? 1.5 : 4} strokeDasharray={i === 0 ? '5 4' : undefined} strokeLinecap="round" strokeLinejoin="round">
                  {CHARACTER.map((line, j) => (
                    <polyline key={j} points={line.map((point) => svg(where(point)).join(',')).join(' ')} {...LINE} />
                  ))}
                </g>
              ))
            }
          </Plane>
        }
        result={
          <>
            <Values seen={text(formatNumber)} said={said} room={describePose([-8.888, -8.888], [-8.888, -8.888], locale)} />
            <p className="qm-widget-product" dangerouslySetInnerHTML={{ __html: renderInline(`$\\begin{pmatrix} a & b & c \\\\ d & e & f \\\\ 0 & 0 & 1 \\end{pmatrix} ${equals(...move.flat()) === '=' ? '=' : '\\approx'} \\begin{pmatrix} ${tex} \\end{pmatrix}$`) }} />
          </>
        }
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        <div className="qm-widget-sliders">
          {move.flat().map((n, k) => (
            <Slider key={k} name={'abcdef'.charAt(k)} locale={locale} min={-limit} max={limit} value={n} onChange={(value) => change(k, value)} />
          ))}
        </div>
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
