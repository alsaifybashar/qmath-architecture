'use client';

import { useMemo, useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { CombinationWidget } from './registry.js';
import type { Pair } from './compute.js';
import { describeCombination, roomFor } from './describe.js';
import { isZero, lattice } from './linear.js';
import { Caption } from './caption.js';
import { Lines, Plane, Sides } from './plane.js';
import { Player, useStory } from './player.js';
import { Slider, Values } from './plot.js';
import { keysOf, mixPair, momentAt } from './story.js';

/** s = av + bw, or with other names for the weights, tip to tail, over the grid of the whole multiples of v and w: that grid fills their span. */
export default function Combination({ widget, locale }: { widget: CombinationWidget; locale: RenderLocale }) {
  const [ownVectors, setVectors] = useState<readonly [Pair, Pair]>(widget.vectors);
  const [ownWeights, setWeights] = useState<Pair>(widget.weights);
  const says = widget.story ?? [];
  const story = useStory(says.length);
  const keys = useMemo(() => keysOf({ weights: widget.weights, vectors: widget.vectors }, widget.story ?? [], {}), [widget]);
  const moment = story.isTold ? momentAt(keys, story.at) : undefined;
  const between = (one: Pair, other: Pair) => mixPair(one, other, moment?.part ?? 1);
  const vectors = moment ? ([between(moment.from.vectors[0], moment.to.vectors[0]), between(moment.from.vectors[1], moment.to.vectors[1])] as const) : ownVectors;
  const weights = moment ? between(moment.from.weights, moment.to.weights) : ownWeights;
  /** What the student changes starts from what they see. */
  const take = (next: { vectors?: readonly [Pair, Pair]; weights?: Pair }) => {
    if (story.isTold) story.leave();
    setVectors(next.vectors ?? vectors);
    setWeights(next.weights ?? weights);
  };
  const [[v, w], [a, b]] = [vectors, weights];
  const av: Pair = [a * v[0], a * v[1]];
  const sum: Pair = [av[0] + b * w[0], av[1] + b * w[1]];
  const [first, second] = widget.weightNames;
  const limit = Math.max(3, ...keys.flatMap((key) => key.weights).map((n) => Math.ceil(Math.abs(n))));
  const text = (format: typeof formatNumber) => describeCombination(vectors, weights, widget.weightNames, widget.range, locale, format, widget.hideSpan);
  const said = story.heard(text(sayNumber));
  return (
    <figure className="qm-widget">
      <p>{widget.intro?.[locale] ?? renderMessages(locale).combinationOf(first, second)}</p>
      <Sides
        result={<Values seen={text(formatNumber)} said={said} room={roomFor.combination(vectors, widget.fixedVectors && !says.some((step) => step.vectors), limit, widget.weightNames, widget.range, locale, widget.hideSpan)} />}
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
            handles={widget.fixedVectors ? [] : [{ name: 'v', at: v, onMove: (to) => take({ vectors: [to, w] }) }, { name: 'w', at: w, onMove: (to) => take({ vectors: [v, to] }) }]}
          >
            {(svg) => (
              <g className="qm-widget-moved">
                <Lines segments={lattice(v, w, widget.range)} svg={svg} />
              </g>
            )}
          </Plane>
        }
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        <div className="qm-widget-sliders">
          <Slider name={first} locale={locale} min={-limit} max={limit} value={a} onChange={(value) => take({ weights: [value, b] })} />
          <Slider name={second} locale={locale} min={-limit} max={limit} value={b} onChange={(value) => take({ weights: [a, value] })} />
        </div>
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
