'use client';

import { useState } from 'react';
import { renderInline } from '../markdown.js';
import { formatNumber, formatPoint, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { CosineWidget } from './registry.js';
import { equals, WIDE } from './describe.js';
import { wave } from './linear.js';
import { Caption } from './caption.js';
import { digits, Legend, Slider, Values } from './plot.js';
import { Samples } from './samples.js';

const LIMIT = 2;

/** One vector of the cosine basis and its weight F: how fast its components vary stays the same, and only their size changes. */
export default function Cosine({ widget, locale }: { widget: CosineWidget; locale: RenderLocale }) {
  const { term, size } = widget;
  const [weight, setWeight] = useState(widget.value);
  const m = renderMessages(locale);
  const at = (k: number) => weight * wave(term, k, size);
  const values = Array.from({ length: size }, (_, k) => at(k));
  const text = (format: typeof formatNumber, of = values) => `x ${equals(...of)} ${formatPoint(of, locale, format)}`;
  return (
    <figure className="qm-widget">
      <p>{m.cosineOf(digits(term), size)}</p>
      <Samples values={values} curve={at} from={() => 0} yMin={-1.05 * LIMIT} yMax={1.05 * LIMIT} label={text(sayNumber)} locale={locale} />
      <Legend names={[m.cosineCurve]} dots={m.component} />
      <Slider name={`F${digits(term)}`} locale={locale} min={-LIMIT} max={LIMIT} value={weight} onChange={setWeight} />
      <p dangerouslySetInnerHTML={{ __html: renderInline(`$x_k = F_{${term}} \\cos\\frac{(2k+1) \\cdot ${term}\\pi}{${2 * size}}$`) }} />
      <Values seen={text(formatNumber)} said={text(sayNumber)} room={text(formatNumber, [...values, 0].map(() => 11 * WIDE))} />
      <Caption text={widget.caption} />
    </figure>
  );
}
