'use client';

import { useMemo, useState } from 'react';
import { renderInline } from '../markdown.js';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { FourierWidget } from './registry.js';
import { PLOT } from './compute.js';
import { describeFourier } from './describe.js';
import { cosineParts, cosineSum } from './linear.js';
import { Caption } from './caption.js';
import { CURVES, Legend, Mark, Plot, Said, StepSlider, Values } from './plot.js';

const PER_VALUE = 20;
const digits = (n: number) => String(n).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'.charAt(Number(d)));

/** Values at 0, 1, 2, … and the sum of their first n cosine terms, which meets all of them once every term is there. */
export default function Fourier({ widget, locale }: { widget: FourierWidget; locale: RenderLocale }) {
  const { values } = widget;
  const size = values.length;
  const [terms, setTerms] = useState(widget.terms);
  const m = renderMessages(locale);
  const parts = useMemo(() => cosineParts(values), [values]);
  const [xMin, xMax] = [-0.5, size - 0.5];
  const xs = useMemo(() => Array.from({ length: PER_VALUE * size + 1 }, (_, i) => xMin + i / PER_VALUE), [size, xMin]);
  // One height for every number of terms, so that the values stay where they are.
  const [yMin, yMax] = useMemo(() => {
    const all = values.flatMap((_, n) => xs.map((x) => cosineSum(parts, n + 1, x)));
    const [low, high] = [Math.min(...values, ...all), Math.max(...values, ...all)];
    const pad = (high - low) * 0.05 || 1;
    return [low - pad, high + pad];
  }, [values, parts, xs]);
  const sx = (x: number) => ((x - xMin) / size) * PLOT.width;
  const sy = (y: number) => ((yMax - y) / (yMax - yMin)) * PLOT.height;
  const d = xs
    .map((x, i) => `${i === 0 ? 'M' : 'L'}${sx(x).toFixed(1)} ${sy(cosineSum(parts, terms, x)).toFixed(1)}`)
    .join('');
  const list = (format: typeof formatNumber) => parts.slice(0, terms).map((part, j) => `F${digits(j)} = ${format(part, locale)}`).join(locale === 'sv' ? '; ' : ', ');
  const said = describeFourier(values, terms, locale, sayNumber);
  return (
    <figure className="qm-widget">
      <p>{m.fourierOf(terms, size)}</p>
      <Plot plot={{ d, yMin, yMax, sx, sy }} xMin={xMin} xMax={xMax} label={said} locale={locale}>
        {values.map((value, k) => (
          <g key={k}>
            <line x1={sx(k)} x2={sx(k)} y1={sy(value)} y2={sy(cosineSum(parts, terms, k))} stroke="currentColor" className={CURVES[1]?.className} />
            <Mark x={sx(k)} y={sy(value)} className={CURVES[1]?.className} hollow />
          </g>
        ))}
      </Plot>
      <Legend names={[m.termSum]} dots={m.values} />
      <StepSlider name={m.terms} text={String(terms)} min={1} max={size} step={1} value={terms} onChange={setTerms} />
      <p dangerouslySetInnerHTML={{ __html: renderInline(`$s_k = \\sum_{j=0}^{${terms - 1}} F_j \\cos\\frac{(2k+1)j\\pi}{${2 * size}}$`) }} />
      <p className="qm-widget-values">
        <Said seen={list(formatNumber)} said={list(sayNumber)} />
      </p>
      <Values seen={describeFourier(values, terms, locale)} said={said} />
      <Caption text={widget.caption} />
    </figure>
  );
}
