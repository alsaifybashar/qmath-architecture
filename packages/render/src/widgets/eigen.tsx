'use client';

import { useMemo, useState } from 'react';
import { formatNumber, formatPoint, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { EigenWidget } from './registry.js';
import type { Matrix, Pair } from './compute.js';
import { describeEigen, describeEigenLines } from './describe.js';
import { eigen, eigenState, isZero, through, toLine, turned, turnStep } from './linear.js';
import { Caption } from './caption.js';
import { Arrow, Lines, MatrixEntries, Plane } from './plane.js';
import { Values } from './plot.js';
import { useRun } from './use-run.js';

/** v and Av: the student moves v until both lie on one line. v is drawn to such a line, so that the numbers are right there. */
export default function Eigen({ widget, locale }: { widget: EigenWidget; locale: RenderLocale }) {
  const [matrix, setMatrix] = useState<Matrix>(widget.matrix);
  const [v, setV] = useState<Pair>(widget.vector);
  const [showsLines, setShowsLines] = useState(false);
  const { isRunning, start, stop } = useRun();
  const m = renderMessages(locale);
  const { range } = widget;
  const found = useMemo(() => eigen(matrix), [matrix]);
  const state = eigenState(matrix, v);
  const text = (format: typeof formatNumber) => describeEigen(state, v, locale, format) + (showsLines ? `\n${describeEigenLines(found, locale, format)}` : '');
  const said = text(sayNumber);
  const [row1, row2] = matrix.map((row) => formatPoint(row, locale, sayNumber)) as [string, string];
  const imageClass = state.kind === 'on' ? 'qm-widget-shape' : 'qm-widget-mark';
  const turn = () => {
    if (isRunning) return stop();
    // A vector to a corner is longer than the picture is wide, and would swing out of it.
    const shorter = Math.min(1, range / Math.hypot(...v));
    const from: Pair = isZero(v) ? [1, 0] : [v[0] * shorter, v[1] * shorter];
    start(
      (done) => setV(done === 1 ? v : turned(from, done * 2 * Math.PI, found.lines)),
      () => setV(turned(from, turnStep(from, found.lines), found.lines)),
    );
  };
  return (
    <figure className="qm-widget">
      <Plane
        extent={range}
        locale={locale}
        label={`${m.eigenOf(row1, row2)} ${said}`}
        tips={[{ name: 'v', at: v, className: 'qm-widget-vector' }, { name: 'Av', at: state.image, className: imageClass }]}
        handles={widget.fixedVectors ? [] : [{ name: 'v', at: v, onMove: (to, reach) => (stop(), setV(toLine(to, found.lines, reach, range))) }]}
      >
        {(svg) => (
          <>
            {showsLines ? (
              <g className="qm-widget-shape" strokeDasharray="2 6">
                <Lines segments={found.lines.map((line) => through([0, 0], line, range))} svg={svg} />
              </g>
            ) : null}
            <Arrow to={state.image} svg={svg} className={imageClass} isDashed={state.kind !== 'on'} />
            <Arrow to={v} svg={svg} className="qm-widget-vector" />
          </>
        )}
      </Plane>
      <Values seen={text(formatNumber)} said={said} isQuiet={isRunning} />
      <p className="qm-widget-control">
        {widget.fixedVectors ? null : (
          <button type="button" onClick={turn}>
            {isRunning ? m.pause : m.turnVector}
          </button>
        )}
        <button type="button" onClick={() => setShowsLines((shown) => !shown)}>
          {showsLines ? m.hideLines : m.showLines}
        </button>
      </p>
      <MatrixEntries matrix={matrix} first={widget.matrix} isFixed={widget.fixedMatrix} locale={locale} onChange={(next) => (stop(), setMatrix(next))} />
      <Caption text={widget.caption} />
    </figure>
  );
}
