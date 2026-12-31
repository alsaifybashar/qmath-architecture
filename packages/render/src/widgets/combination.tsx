'use client';

import { useState } from 'react';
import { renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { CombinationWidget } from './registry.js';
import type { Pair } from './compute.js';
import { describeCombination } from './describe.js';
import { lattice } from './linear.js';
import { Caption } from './caption.js';
import { Arrow, Lines, Plane } from './plane.js';
import { Slider, Values } from './plot.js';

/** s = av + bw, tip to tail, over the grid of the whole multiples of v and w: that grid fills their span. */
export default function Combination({ widget, locale }: { widget: CombinationWidget; locale: RenderLocale }) {
  const [vectors, setVectors] = useState<readonly [Pair, Pair]>(widget.vectors);
  const [weights, setWeights] = useState(widget.weights);
  const [[v, w], [a, b]] = [vectors, weights];
  const av: Pair = [a * v[0], a * v[1]];
  const sum: Pair = [av[0] + b * w[0], av[1] + b * w[1]];
  const limit = Math.max(3, ...widget.weights.map((n) => Math.ceil(Math.abs(n))));
  const said = describeCombination(vectors, weights, locale, sayNumber);
  return (
    <figure className="qm-widget">
      <Plane
        extent={widget.range}
        locale={locale}
        label={`${renderMessages(locale).combinationOf} ${said}`}
        tips={[{ name: 'v', at: v, className: 'qm-widget-vector' }, { name: 'w', at: w, className: 'qm-widget-mark' }, { name: 's', at: sum, className: 'qm-widget-shape' }]}
        handles={widget.fixedVectors ? [] : [{ name: 'v', at: v, onMove: (to) => setVectors([to, w]) }, { name: 'w', at: w, onMove: (to) => setVectors([v, to]) }]}
      >
        {(svg) => (
          <>
            <g className="qm-widget-shape" strokeOpacity={0.4}>
              <Lines segments={lattice(v, w, widget.range)} svg={svg} />
            </g>
            <Arrow to={av} svg={svg} className="qm-widget-vector" isDashed />
            <Arrow from={av} to={sum} svg={svg} className="qm-widget-mark" isDashed />
            <Arrow to={v} svg={svg} className="qm-widget-vector" />
            <Arrow to={w} svg={svg} className="qm-widget-mark" />
            <Arrow to={sum} svg={svg} className="qm-widget-shape" />
          </>
        )}
      </Plane>
      <Slider name="a" locale={locale} min={-limit} max={limit} value={a} onChange={(value) => setWeights([value, b])} />
      <Slider name="b" locale={locale} min={-limit} max={limit} value={b} onChange={(value) => setWeights([a, value])} />
      <Values seen={describeCombination(vectors, weights, locale)} said={said} />
      <Caption text={widget.caption} />
    </figure>
  );
}
