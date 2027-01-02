'use client';

import { useMemo, useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { ShiftWidget } from './registry.js';
import { applyMatrix, type Matrix, type Pair } from './compute.js';
import { describeShift, roomFor } from './describe.js';
import { lattice } from './linear.js';
import { Caption } from './caption.js';
import { Lines, MatrixNumbers, Plane, Sides, SQUARE } from './plane.js';
import { Player, useStory } from './player.js';
import { LINE, StepSlider, Values } from './plot.js';
import { keysOf, mix, momentAt } from './story.js';

/** What A − λI does to the plane while the student moves λ: at an eigenvalue the plane falls together, and det(A − λI) is 0. */
export default function Shift({ widget, locale }: { widget: ShiftWidget; locale: RenderLocale }) {
  const { matrix, range, min, max } = widget;
  const [own, setLambda] = useState(widget.lambda);
  const says = widget.story ?? [];
  const story = useStory(says.length);
  const keys = useMemo(() => keysOf({ lambda: widget.lambda }, widget.story ?? [], {}), [widget]);
  const moment = story.isTold ? momentAt(keys, story.at) : undefined;
  const lambda = moment ? mix(moment.from.lambda, moment.to.lambda, moment.part) : own;
  const shifted: Matrix = [[matrix[0][0] - lambda, matrix[0][1]], [matrix[1][0], matrix[1][1] - lambda]];
  const m = renderMessages(locale);
  const text = (format: typeof formatNumber) => describeShift(matrix, lambda, locale, format);
  const said = story.heard(text(sayNumber));
  const image = SQUARE.map((p) => applyMatrix(shifted, p));
  const tips: Pair[] = [[shifted[0][0], shifted[1][0]], [shifted[0][1], shifted[1][1]]];
  const change = (value: number) => {
    if (story.isTold) story.leave();
    // Tenths, without the rounding errors that would miss an eigenvalue.
    setLambda(value / 10);
  };
  return (
    <figure className="qm-widget">
      <p>{m.shiftOf}</p>
      <Sides
        picture={
          <Plane extent={range} locale={locale} label={said} arrows={tips.map((to, i) => ({ name: `(A − λI)e${'₁₂'.charAt(i)}`, to }))}>
            {(svg) => {
              const points = (corners: Pair[]) => corners.map((p) => svg(p).join(',')).join(' ');
              return (
                <>
                  <g className="qm-widget-moved">
                    <Lines segments={lattice(tips[0] ?? [0, 0], tips[1] ?? [0, 0], range)} svg={svg} />
                  </g>
                  <polygon points={points(SQUARE)} strokeDasharray="6 4" {...LINE} />
                  <polygon points={points(image)} fill="currentColor" fillOpacity={0.2} stroke="currentColor" className="qm-widget-shape" />
                </>
              );
            }}
          </Plane>
        }
        result={
          <>
            <Values seen={text(formatNumber)} said={said} room={roomFor.shift(locale)} />
            <MatrixNumbers name="A - \lambda I" matrix={shifted} isFixed locale={locale} onChange={() => {}} />
          </>
        }
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        <StepSlider name="λ" text={formatNumber(lambda, locale)} said={sayNumber(lambda, locale)} room={formatNumber(-8.888, locale)} min={10 * min} max={10 * max} step={1} value={Math.round(10 * lambda)} onChange={change} />
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
