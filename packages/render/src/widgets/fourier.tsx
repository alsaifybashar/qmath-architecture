'use client';

import { useMemo, useState } from 'react';
import { renderInline } from '../markdown.js';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { FourierWidget } from './registry.js';
import { describeFourier, equals, roomFor } from './describe.js';
import { cosineParts, cosineSum } from './linear.js';
import { Caption } from './caption.js';
import { digits, Legend, Said, StepSlider, Values } from './plot.js';
import { samplePoints, Samples } from './samples.js';

/** Values at 0, 1, 2, … and the sum of their first n cosine terms, which meets all of them once every term is there. */
export default function Fourier({ widget, locale }: { widget: FourierWidget; locale: RenderLocale }) {
  const { values } = widget;
  const size = values.length;
  const [terms, setTerms] = useState(widget.terms);
  const m = renderMessages(locale);
  const parts = useMemo(() => cosineParts(values), [values]);
  const xs = useMemo(() => samplePoints(size), [size]);
  // One height for every number of terms, so that the values stay where they are.
  const [yMin, yMax] = useMemo(() => {
    const all = values.flatMap((_, n) => xs.map((x) => cosineSum(parts, n + 1, x)));
    const [low, high] = [Math.min(...values, ...all), Math.max(...values, ...all)];
    // To a round number beyond the lowest and the highest point.
    const unit = 10 ** Math.floor(Math.log10((high - low) / 2 || 1));
    return [(Math.ceil(low / unit) - 1) * unit, (Math.floor(high / unit) + 1) * unit];
  }, [values, parts, xs]);
  const list = (format: typeof formatNumber, count = terms) => parts.slice(0, count).map((part, j) => `F${digits(j)} ${equals(part)} ${format(part, locale)}`).join(locale === 'sv' ? '; ' : ', ');
  const said = describeFourier(values, terms, locale, sayNumber);
  return (
    <figure className="qm-widget">
      <p>{m.fourierOf(terms, size)}</p>
      <Samples values={values} curve={(k) => cosineSum(parts, terms, k)} from={(k) => cosineSum(parts, terms, k)} yMin={yMin} yMax={yMax} label={said} locale={locale} />
      <Legend names={[m.termSum]} dots={m.values} />
      <StepSlider name={m.terms} text={String(terms)} room={String(size)} min={1} max={size} step={1} value={terms} onChange={setTerms} />
      <p dangerouslySetInnerHTML={{ __html: renderInline(`$s_k = \\sum_{j=0}^{${terms - 1}} F_j \\cos\\frac{(2k+1)j\\pi}{${2 * size}}$`) }} />
      <p className="qm-widget-list" data-room={list(formatNumber, size)}>
        <span>
          <Said seen={list(formatNumber)} said={list(sayNumber)} />
        </span>
      </p>
      <Values seen={describeFourier(values, terms, locale)} said={said} room={roomFor.fourier(locale)} />
      <Caption text={widget.caption} />
    </figure>
  );
}
