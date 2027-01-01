'use client';

import { useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { CombinationWidget } from './registry.js';
import type { Pair } from './compute.js';
import { describeCombination, roomFor } from './describe.js';
import { isZero, lattice } from './linear.js';
import { Caption } from './caption.js';
import { Lines, Plane, Sides } from './plane.js';
import { Slider, Values } from './plot.js';

/** s = av + bw, or with other names for the weights, tip to tail, over the grid of the whole multiples of v and w: that grid fills their span. */
export default function Combination({ widget, locale }: { widget: CombinationWidget; locale: RenderLocale }) {
  const [vectors, setVectors] = useState<readonly [Pair, Pair]>(widget.vectors);
  const [weights, setWeights] = useState(widget.weights);
  const [[v, w], [a, b]] = [vectors, weights];
  const av: Pair = [a * v[0], a * v[1]];
  const sum: Pair = [av[0] + b * w[0], av[1] + b * w[1]];
  const [first, second] = widget.weightNames;
  const limit = Math.max(3, ...widget.weights.map((n) => Math.ceil(Math.abs(n))));
  const text = (format: typeof formatNumber) => describeCombination(vectors, weights, widget.weightNames, widget.range, locale, format, widget.hideSpan);
  const said = text(sayNumber);
  return (
    <figure className="qm-widget">
      <p>{renderMessages(locale).combinationOf(first, second)}</p>
      <Sides
        result={<Values seen={text(formatNumber)} said={said} room={roomFor.combination(vectors, widget.fixedVectors, limit, widget.weightNames, widget.range, locale, widget.hideSpan)} />}
        picture={
          <Plane
            extent={widget.range}
            locale={locale}
            label={said}
            arrows={[
              { ...(isZero(av) ? {} : { name: `${first}v` }), to: av, className: 'qm-widget-vector', isDashed: true },
              { ...(isZero([b * w[0], b * w[1]]) ? {} : { name: `${second}w` }), isNamedInMiddle: true, from: av, to: sum, className: 'qm-widget-mark', isDashed: true },
              { name: 'v', to: v, className: 'qm-widget-vector' },
              { name: 'w', to: w, className: 'qm-widget-mark' },
              { name: 's', to: sum, className: 'qm-widget-shape' },
            ]}
            handles={widget.fixedVectors ? [] : [{ name: 'v', at: v, onMove: (to) => setVectors([to, w]) }, { name: 'w', at: w, onMove: (to) => setVectors([v, to]) }]}
          >
            {(svg) => (
              <g className="qm-widget-shape" strokeOpacity={0.75}>
                <Lines segments={lattice(v, w, widget.range)} svg={svg} />
              </g>
            )}
          </Plane>
        }
      >
        <div className="qm-widget-sliders">
          <Slider name={first} locale={locale} min={-limit} max={limit} value={a} onChange={(value) => setWeights([value, b])} />
          <Slider name={second} locale={locale} min={-limit} max={limit} value={b} onChange={(value) => setWeights([a, value])} />
        </div>
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
