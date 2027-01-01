'use client';

import { useMemo, useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { SingularWidget } from './registry.js';
import { applyMatrix, type Matrix, type Pair } from './compute.js';
import { describeSingular } from './describe.js';
import { singularValues, toLine } from './linear.js';
import { Caption } from './caption.js';
import { MatrixEntries, Plane } from './plane.js';
import { LINE, Values } from './plot.js';

const CIRCLE = Array.from({ length: 90 }, (_, i): Pair => [Math.cos((i * Math.PI) / 45), Math.sin((i * Math.PI) / 45)]);

/** A unit vector x and Ax: the student moves x around the circle until Ax is longest or shortest. Ax is drawn to both directions, so that the numbers are right there. */
export default function Singular({ widget, locale }: { widget: SingularWidget; locale: RenderLocale }) {
  const [matrix, setMatrix] = useState<Matrix>(widget.matrix);
  const [x, setX] = useState<Pair>([1, 0]);
  const { values, lines } = useMemo(() => singularValues(matrix), [matrix]);
  const { range } = widget;
  const said = describeSingular(matrix, x, values, range, locale, sayNumber);
  const unit = ([a, b]: Pair): Pair => [a / Math.hypot(a, b), b / Math.hypot(a, b)];
  const move = (to: Pair, reach: number) => {
    // An arrow key moves x by up to a tenth: with less reach it could pass over a direction, and with more never leave it.
    if (Math.hypot(...to) > 0) setX(unit(toLine(unit(to), lines, Math.max(reach, 0.05), range)));
  };
  return (
    <figure className="qm-widget">
      <p>{renderMessages(locale).singularOf}</p>
      <Plane
        extent={range}
        locale={locale}
        label={said}
        arrows={[
          { name: 'Ax', to: applyMatrix(matrix, x), className: 'qm-widget-mark' },
          { name: 'x', to: x, className: 'qm-widget-vector' },
        ]}
        handles={[{ name: 'x', at: x, onMove: move }]}
      >
        {(svg) => {
          const points = (corners: Pair[]) => corners.map((p) => svg(p).join(',')).join(' ');
          return (
            <>
              <polygon points={points(CIRCLE.map((p) => applyMatrix(matrix, p)))} fill="currentColor" fillOpacity={0.2} stroke="currentColor" className="qm-widget-shape" />
              <polygon points={points(CIRCLE)} strokeDasharray="6 4" {...LINE} />
            </>
          );
        }}
      </Plane>
      <div className="qm-widget-room">
        <Values seen={describeSingular(matrix, x, values, range, locale, formatNumber)} said={said} />
      </div>
      <MatrixEntries matrix={matrix} first={widget.matrix} ready={widget.matrices} isFixed={widget.fixedMatrix} locale={locale} onChange={setMatrix} />
      <Caption text={widget.caption} />
    </figure>
  );
}
