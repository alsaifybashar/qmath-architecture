'use client';

import { useState } from 'react';
import { formatNumber, formatPoint, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { MatrixWidget, TransformWidget } from './registry.js';
import { applyMatrix, matrixView, type Matrix as Entries, type Pair } from './compute.js';
import { describeAreaChange, describeMatrix, movedVectors } from './describe.js';
import { lattice } from './linear.js';
import { Caption } from './caption.js';
import { Arrow, Lines, MatrixEntries, Plane, SQUARE } from './plane.js';
import { LINE, Values } from './plot.js';

/**
 * What a 2×2 matrix does to the unit square, the base vectors and the author's vectors; the student changes its entries.
 * As `transform` it also moves the grid of the plane, tells the change of area, keeps the view and lets the vectors be moved.
 */
export default function Matrix({ widget, locale }: { widget: MatrixWidget | TransformWidget; locale: RenderLocale }) {
  const [matrix, setMatrix] = useState<Entries>(widget.matrix);
  const [vectors, setVectors] = useState<Pair[]>(widget.vectors);
  const plane = widget.type === 'transform' ? widget : undefined;
  const moved = movedVectors(matrix, vectors);
  const image = SQUARE.map((p) => applyMatrix(matrix, p));
  const view = plane ? { extent: plane.range } : matrixView([...image, ...moved.flatMap(({ from, to }) => [from, to])]);
  const m = renderMessages(locale);
  const text = (format: typeof formatNumber) => describeMatrix(matrix, vectors, locale, format) + (plane ? `\n${describeAreaChange(matrix, locale, format)}` : '');
  const said = text(sayNumber);
  const rows = matrix.map((row) => formatPoint(row, locale, sayNumber)) as [string, string];
  const mark = (i: number) => (i < 2 ? undefined : 'qm-widget-mark');
  const own = moved.slice(2);
  const [e1 = [0, 0], e2 = [0, 0]] = moved.map(({ to }): Pair => to);
  return (
    <figure className="qm-widget">
      <Plane
        {...view}
        isFitted={!plane}
        locale={locale}
        label={`${plane ? m.transformOf(...rows) : m.matrixOf(...rows)} ${said}`}
        tips={[
          ...moved.map(({ name, to }, i) => ({ name: plane ? `A${name}` : name, at: to, className: mark(i) })),
          ...(plane ? own.map(({ name, from }) => ({ name, at: from, className: 'qm-widget-vector' })) : []),
        ]}
        handles={plane && !plane.fixedVectors ? own.map(({ name, from }, i) => ({ name, at: from, onMove: (to) => setVectors((all) => all.map((old, j) => (i === j ? to : old))) })) : []}
      >
        {(svg) => {
          const points = (corners: Pair[]) => corners.map((p) => svg(p).join(',')).join(' ');
          return (
            <>
              {plane ? (
                <g className="qm-widget-shape" strokeOpacity={0.4}>
                  <Lines segments={lattice(e1, e2, plane.range)} svg={svg} />
                </g>
              ) : null}
              <polygon points={points(SQUARE)} strokeDasharray="6 4" {...LINE} />
              <polygon points={points(image)} fill="currentColor" fillOpacity={0.2} stroke="currentColor" className="qm-widget-shape" />
              {moved.map(({ name, from, to }, i) => (
                <g key={name}>
                  {i < 2 ? null : <Arrow to={from} svg={svg} className={plane ? 'qm-widget-vector' : 'qm-widget-mark'} isDashed={!plane} />}
                  <Arrow to={to} svg={svg} className={mark(i)} isDashed={plane !== undefined && i > 1} />
                </g>
              ))}
            </>
          );
        }}
      </Plane>
      <MatrixEntries matrix={matrix} first={widget.matrix} isFixed={plane?.fixedMatrix === true} locale={locale} onChange={setMatrix} />
      <Values seen={text(formatNumber)} said={said} />
      <Caption text={widget.caption} />
    </figure>
  );
}
