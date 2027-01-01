'use client';

import { useMemo, useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { EigenWidget } from './registry.js';
import type { Matrix, Pair } from './compute.js';
import { describeEigen, describeEigenLines } from './describe.js';
import { eigen, eigenState, isZero, rank, through, toLine, turned, turnStep } from './linear.js';
import { Caption } from './caption.js';
import { Lines, MatrixEntries, Plane, type ArrowShape } from './plane.js';
import { Verdict } from './plot.js';
import { useRun } from './use-run.js';

/** v and Av: the student moves v until both lie on one line. v is drawn to such a line, so that the numbers are right there. */
export default function Eigen({ widget, locale }: { widget: EigenWidget; locale: RenderLocale }) {
  const [matrix, setMatrix] = useState<Matrix>(widget.matrix);
  const [v, setV] = useState<Pair>(widget.vector);
  /** Whether v came here by the power method from a vector that is not an eigenvector. */
  const [comesClose, setComesClose] = useState(false);
  const [showsLines, setShowsLines] = useState(false);
  const { isRunning, start, stop } = useRun();
  const m = renderMessages(locale);
  const { range } = widget;
  const goal = widget.intro?.[locale] ?? (widget.fixedVectors ? undefined : widget.power ? m.powerOf : m.eigenGoal);
  const found = useMemo(() => eigen(matrix), [matrix]);
  const state = eigenState(matrix, v, comesClose);
  const linesText = (format: typeof formatNumber) => (showsLines ? describeEigenLines(found, locale, format) : '');
  const text = (format: typeof formatNumber) => describeEigen(matrix, v, range, locale, format, comesClose);
  // While v turns, a screen reader keeps the last text; where v stops is then a change that it reads.
  const [before, setBefore] = useState('');
  const said = isRunning ? before : `${text(sayNumber)}\n${linesText(sayNumber)}`.trimEnd();
  const imageClass = state.kind === 'on' ? 'qm-widget-shape' : 'qm-widget-mark';
  const arrows: ArrowShape[] = [
    { name: 'Av', to: state.image, className: imageClass, isDashed: state.kind !== 'on' },
    { name: 'v', to: v, className: 'qm-widget-vector' },
  ];
  // The shorter of two arrows on one line lies on top, so that both are seen.
  const isShorter = Math.hypot(...state.image) < Math.hypot(...v);
  /** One step of the power method. */
  const multiply = () => {
    const [x, y] = state.image;
    const largest = Math.abs(y) > Math.abs(x) ? y : x;
    if (largest === 0) return;
    setV([x / largest + 0, y / largest + 0]);
    // A matrix whose columns are dependent takes every vector to an eigenvector at once.
    setComesClose(state.kind !== 'on' && rank([matrix[0][0], matrix[1][0]], [matrix[0][1], matrix[1][1]]) === 2);
  };
  const changeMatrix = (next: Matrix) => {
    stop();
    setMatrix(next);
    // A step far from an eigenvector may be one of the next matrix, but one that was almost there never is.
    setComesClose(comesClose && state.kind === 'off' && (state.degrees < 0.1 || state.degrees > 179.9));
  };
  const turn = () => {
    if (isRunning) return stop();
    setBefore(said);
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
      <p>{goal === undefined ? m.eigenOf : `${m.eigenOf} ${goal}`}</p>
      <div className="qm-widget-sides">
        <div>
          <Plane
            extent={range}
            locale={locale}
            label={said}
            arrows={isShorter ? arrows.reverse() : arrows}
            handles={widget.fixedVectors ? [] : [{ name: 'v', at: v, onMove: (to, reach) => (stop(), setComesClose(false), setV(toLine(to, found.lines, reach, range))) }]}
          >
            {(svg) =>
              showsLines ? (
                <g className="qm-widget-shape" strokeDasharray="2 6">
                  <Lines segments={found.lines.map((line) => through([0, 0], line, range))} svg={svg} />
                </g>
              ) : null
            }
          </Plane>
        </div>
        <div>
          <p className="qm-widget-control">
            {widget.fixedVectors ? null : widget.power ? (
              <button type="button" className="qm-button" onClick={multiply}>
                {m.multiplyVector}
              </button>
            ) : (
              <button type="button" className="qm-button" data-room={isRunning ? m.turnVector : m.pause} onClick={turn}>
                {isRunning ? m.pause : m.turnVector}
              </button>
            )}
            <button type="button" data-room={showsLines ? m.showLines : m.hideLines} onClick={() => setShowsLines((shown) => !shown)}>
              {showsLines ? m.hideLines : m.showLines}
            </button>
          </p>
          <Verdict seen={text(formatNumber)} more={linesText(formatNumber)} said={said} isFound={state.kind === 'on'} />
          <MatrixEntries matrix={matrix} first={widget.matrix} ready={widget.matrices} isFixed={widget.fixedMatrix} locale={locale} onChange={changeMatrix} />
        </div>
      </div>
      <Caption text={widget.caption} />
    </figure>
  );
}
