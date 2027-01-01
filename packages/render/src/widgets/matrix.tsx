'use client';

import { useState } from 'react';
import { formatNumber, formatPoint, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { MatrixWidget, TransformWidget } from './registry.js';
import { applyMatrix, matrixView, type Matrix as Entries, type Pair } from './compute.js';
import { describeAreaChange, describeMatrix, movedVectors } from './describe.js';
import { lattice, type Segment } from './linear.js';
import { Caption } from './caption.js';
import { Lines, MatrixEntries, Plane, SQUARE } from './plane.js';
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
  const text = (format: typeof formatNumber) => describeMatrix(matrix, vectors, locale, format, plane?.range, plane?.hideArea) + (plane && !plane.hideArea ? `\n${describeAreaChange(matrix, locale, format)}` : '');
  const said = text(sayNumber);
  const rows = matrix.map((row) => formatPoint(row, locale, sayNumber)) as [string, string];
  const mark = (i: number) => (i < 2 ? undefined : 'qm-widget-mark');
  const own = moved.slice(2);
  const [e1 = [0, 0], e2 = [0, 0]] = moved.map(({ to }): Pair => to);
  return (
    <figure className="qm-widget">
      {plane ? <p>{m.transformOf}</p> : null}
      <Plane
        {...view}
        isFitted={!plane}
        locale={locale}
        label={plane ? said : `${m.matrixOf(...rows)} ${said}`}
        arrows={moved.flatMap(({ name, from, to }, i) => [
          ...(i < 2 ? [] : [{ to: from, ...(plane ? { name, className: 'qm-widget-vector' } : { className: 'qm-widget-mark', isDashed: true }) }]),
          { name: plane ? `A${name}` : name, to, className: mark(i), isDashed: plane !== undefined && i > 1 },
        ])}
        marks={[SQUARE, image].flatMap((shape) => shape.map((corner, i): Segment => [corner, shape[(i + 1) % 4] ?? corner]))}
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
            </>
          );
        }}
      </Plane>
      <MatrixEntries matrix={matrix} first={widget.matrix} ready={plane?.matrices} isFixed={plane?.fixedMatrix === true} locale={locale} onChange={setMatrix} />
      <Values seen={text(formatNumber)} said={said} />
      <Caption text={widget.caption} />
    </figure>
  );
}
