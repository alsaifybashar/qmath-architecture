'use client';

import { useMemo, useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { RankWidget } from './registry.js';
import { Caption } from './caption.js';
import { addedTerms } from './data.js';
import { describeRank, digits, longest } from './describe.js';
import { Sides } from './plane.js';
import { Player, useStory } from './player.js';
import { StepSlider, Values } from './plot.js';
import { keysOf, mix, momentAt } from './story.js';

const SIDE = 440;

/** A matrix built from the terms σuvᵀ of its singular value decomposition, one after another, beside what is still missing. */
export default function Rank({ widget, locale }: { widget: RankWidget; locale: RenderLocale }) {
  const m = renderMessages(locale);
  const count = widget.values.length;
  const [own, setK] = useState(1);
  const says = widget.story ?? [];
  const story = useStory(says.length);
  const keys = useMemo(() => keysOf<object, { k: number }>({ k: 0 }, widget.story ?? [], {}), [widget]);
  const moment = story.isTold ? momentAt(keys, story.at) : undefined;
  const k = moment ? mix(moment.from.k, moment.to.k, moment.part) : own;
  // The names, the slider and the text tell of the terms that are all in.
  const done = moment ? (moment.part < 1 ? moment.from : moment.to).k : own;
  const whole = addedTerms(widget, count);
  const sum = addedTerms(widget, k);
  const rest = whole.map((row, i) => row.map((n, j) => n - (sum[i]?.[j] ?? 0)));
  const most = Math.max(...[whole, ...widget.values.map((_, i) => addedTerms(widget, i + 1))].flat(2).map(Math.abs));
  const said = story.heard(describeRank(widget, done, true, locale, sayNumber));
  // Whole numbers while a term comes in, because decimals would flicker, and where decimals would not fit in a cell.
  const digit = k === done && most < (widget.left[0]?.length === 5 || widget.right[0]?.length === 5 ? 10 : 100) ? 10 : 1;
  return (
    <figure className="qm-widget">
      <p>{widget.intro?.[locale] ?? m.rankOf}</p>
      <Sides
        picture={
          <div role="img" aria-label={said} className="qm-widget-cells">
            {[{ name: `A${digits(done)}`, rows: sum }, { name: `A − A${digits(done)}`, rows: rest }].map(({ name, rows }, side) => (
              <svg key={side} viewBox={`-10 -60 ${SIDE + 20} ${SIDE + 70}`} aria-hidden="true">
                <text x={SIDE / 2} y={-18} textAnchor="middle">
                  {name}
                </text>
                {rows.map((row, i) =>
                  row.map((n, j) => {
                    const [width, height] = [SIDE / row.length, SIDE / rows.length];
                    return (
                      <g key={`${i} ${j}`} className={n < 0 ? 'qm-widget-mark' : 'qm-widget-vector'}>
                        <rect x={j * width + 3} y={i * height + 3} width={width - 6} height={height - 6} rx={8} fill="currentColor" fillOpacity={(0.45 * Math.abs(n)) / most} stroke="currentColor" strokeOpacity={0.4} />
                        <text x={(j + 0.5) * width} y={(i + 0.5) * height} dy="0.35em" textAnchor="middle">
                          {formatNumber(Math.round(n * digit) / digit, locale).replace('-', '−')}
                        </text>
                      </g>
                    );
                  }),
                )}
              </svg>
            ))}
          </div>
        }
        result={<Values seen={describeRank(widget, done, false, locale)} said={said} room={longest(Array.from({ length: count + 1 }, (_, i) => describeRank(widget, i, false, locale)))} />}
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        <div className="qm-widget-sliders">
          <StepSlider name="k" text={String(done)} room={String(count)} min={0} max={count} step={1} value={done} onChange={(value) => (story.isTold && story.leave(), setK(value))} />
        </div>
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
