'use client';

import { useState } from 'react';
import { renderInline } from '../markdown.js';
import { formatList, formatNumber, formatPoint, renderMessages, type RenderLocale } from '../messages.js';
import type { MatrixWidget } from './registry.js';
import { applyMatrix, arrowPath, matrixView, SURFACE, tipLabels, type Matrix as Entries, type Pair } from './compute.js';
import { describeMatrix, movedVectors } from './describe.js';
import { Caption } from './caption.js';
import { LINE, Slider } from './plot.js';

const SQUARE: Pair[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** What a 2×2 matrix does to the unit square, the base vectors and the author's vectors; the student changes its entries. */
export default function Matrix({ widget, locale }: { widget: MatrixWidget; locale: RenderLocale }) {
  const [entries, setEntries] = useState(() => widget.matrix.flat());
  const [a = 0, b = 0, c = 0, d = 0] = entries;
  const matrix: Entries = [[a, b], [c, d]];
  const limit = Math.max(3, ...widget.matrix.flat().map((n) => Math.ceil(Math.abs(n))));
  const vectors = movedVectors(matrix, widget.vectors);
  const image = SQUARE.map((p) => applyMatrix(matrix, p));
  const { extent, grid } = matrixView([...image, ...vectors.flatMap(({ from, to }) => [from, to])]);
  const half = SURFACE.size / 2;
  const svg = ([x, y]: Pair): Pair => [(x / extent) * half, (-y / extent) * half];
  const points = (corners: Pair[]) => corners.map((p) => svg(p).join(',')).join(' ');
  const lines = Array.from({ length: 2 * Math.floor(extent / grid) + 1 }, (_, i) => ((i - Math.floor(extent / grid)) * grid * half) / extent);
  const { labels, margin } = tipLabels(vectors.map(({ name, to }) => ({ name, at: svg(to) })), half);
  const text = describeMatrix(matrix, widget.vectors, locale);
  const range = `[${formatList([-extent, extent], locale)}]`;
  const tex = entries.map((n) => formatNumber(n, locale).replace(',', '{,}'));
  return (
    <figure className="qm-widget">
      <svg
        viewBox={`${-half - margin} ${-half - margin} ${2 * (half + margin)} ${2 * (half + margin)}`}
        role="img"
        aria-label={`${renderMessages(locale).matrixOf(formatPoint(matrix[0], locale), formatPoint(matrix[1], locale))} ${text}`}
        className="qm-widget-plane"
      >
        {lines.map((at) => (
          <path key={at} d={`M${at} ${-half}V${half}M${-half} ${at}H${half}`} strokeOpacity={at === 0 ? 1 : 0.25} {...LINE} className="qm-widget-axis" />
        ))}
        <polygon points={points(SQUARE)} strokeDasharray="6 4" {...LINE} />
        <polygon points={points(image)} fill="currentColor" fillOpacity={0.2} stroke="currentColor" className="qm-widget-shape" />
        {vectors.map(({ name, from, to }, i) => (
          <g key={name} className={i < 2 ? undefined : 'qm-widget-mark'}>
            {i < 2 ? null : <path d={arrowPath([0, 0], svg(from))} strokeDasharray="6 4" {...LINE} />}
            <path d={arrowPath([0, 0], svg(to))} strokeWidth={2.5} {...LINE} />
          </g>
        ))}
        {labels.map(({ names, at: [x, y] }) => (
          <text key={names[0]} x={x + (x < 0 ? -8 : 8)} y={y + (y > 0 ? 20 : -6)} textAnchor={x < 0 ? 'end' : 'start'} fontSize={20} fill="currentColor" className={names.some((n) => n.startsWith('e')) ? undefined : 'qm-widget-mark'}>
            {names.join(', ')}
          </text>
        ))}
      </svg>
      <p className="qm-widget-range">
        x ∈ {range}, y ∈ {range}
      </p>
      <p dangerouslySetInnerHTML={{ __html: renderInline(`$A = \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} = \\begin{pmatrix} ${tex[0]} & ${tex[1]} \\\\ ${tex[2]} & ${tex[3]} \\end{pmatrix}$`) }} />
      {entries.map((n, i) => (
        <Slider key={i} name={'abcd'.charAt(i)} text={formatNumber(n, locale)} min={-limit} max={limit} value={n} onChange={(value) => setEntries((all) => all.map((old, j) => (i === j ? value : old)))} />
      ))}
      <output className="qm-widget-values">{text}</output>
      <Caption text={widget.caption} />
    </figure>
  );
}
