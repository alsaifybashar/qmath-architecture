'use client';

import { useMemo, useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { EigenWidget } from './registry.js';
import type { Matrix, Pair } from './compute.js';
import { describeEigen, describeEigenLines, roomFor } from './describe.js';
import { arc, eigen, eigenState, isZero, missedAfter, onlyNears, through, toLine, turned, turnStep, type Segment } from './linear.js';
import { Caption } from './caption.js';
import { Lines, MatrixNumbers, MatrixSliders, Plane, Sides, type ArrowShape } from './plane.js';
import { LINE, Verdict } from './plot.js';
import { useRun } from './use-run.js';

/** v and Av: the student moves v until both lie on one line. v is drawn to such a line, so that the numbers are right there. */
export default function Eigen({ widget, locale }: { widget: EigenWidget; locale: RenderLocale }) {
  const [matrix, setMatrix] = useState<Matrix>(widget.matrix);
  const [v, setV] = useState<Pair>(widget.vector);
  /** Lines that v does not lie on, however close the power method has brought it. */
  const [missed, setMissed] = useState<Pair[]>([]);
  const [showsLines, setShowsLines] = useState(false);
  const { isRunning, start, stop } = useRun();
  const m = renderMessages(locale);
  const { range } = widget;
  const goal = widget.intro?.[locale] ?? (widget.fixedVectors ? undefined : widget.power ? m.powerOf : m.eigenGoal);
  const found = useMemo(() => eigen(matrix), [matrix]);
  const comesClose = onlyNears(v, found.lines, missed);
  const state = eigenState(matrix, v, comesClose);
  const linesText = (format: typeof formatNumber) => (showsLines ? describeEigenLines(found, locale, format) : '');
  const text = (format: typeof formatNumber) => describeEigen(matrix, v, range, locale, format, comesClose);
  // While v turns, a screen reader keeps the last text; where v stops is then a change that it reads.
  const [before, setBefore] = useState('');
  const said = isRunning ? before : `${text(sayNumber)}\n${linesText(sayNumber)}`.trimEnd();
  const imageClass = state.kind === 'on' ? 'qm-widget-shape' : 'qm-widget-mark';
  const arrows: ArrowShape[] = [
    { name: 'Av', to: state.image, className: imageClass },
    { name: 'v', to: v, className: 'qm-widget-vector' },
  ];
  // The shorter of two arrows on one line lies on top, so that both are seen.
  const isShorter = Math.hypot(...state.image) < Math.hypot(...v);
  /** The angle between them, drawn inside both arrows. */
  const angle = arc(v, state.image, Math.min(range / 4, 0.5 * Math.hypot(...v), 0.5 * Math.hypot(...state.image)));
  /** One step of the power method. */
  const multiply = () => {
    if (isZero(state.image)) return;
    // An eigenvector stays on its line. Scaling v itself keeps it there, where the rounding errors of Av would grow with each step.
    const isOn = state.kind === 'on';
    const [x, y] = isOn ? v : state.image;
    const largest = Math.abs(y) > Math.abs(x) ? y : x;
    setV([x / largest + 0, y / largest + 0]);
    if (!isOn) setMissed(missedAfter(matrix, found.lines, missed));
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
  const change = (next: Matrix) => (stop(), setMatrix(next));
  return (
    <figure className="qm-widget">
      <p>{goal === undefined ? m.eigenOf : `${m.eigenOf} ${goal}`}</p>
      <Sides
        picture={
          <Plane
            extent={range}
            locale={locale}
            label={said}
            marks={angle.slice(1).map((end, i): Segment => [angle[i] ?? end, end])}
            arrows={isShorter ? arrows.reverse() : arrows}
            handles={widget.fixedVectors ? [] : [{ name: 'v', at: v, onMove: (to, reach) => (stop(), setMissed([]), setV(toLine(to, found.lines, reach, range))) }]}
          >
            {(svg) => (
              <>
                {showsLines ? (
                  <g className="qm-widget-shape" strokeDasharray="2 6">
                    <Lines segments={found.lines.map((line) => through([0, 0], line, range))} svg={svg} />
                  </g>
                ) : null}
                <polyline points={angle.map((p) => svg(p).join(',')).join(' ')} strokeWidth={2} {...LINE} />
              </>
            )}
          </Plane>
        }
        result={
          <>
            <Verdict seen={text(formatNumber)} said={said} room={roomFor.eigen(locale)} isFound={state.kind === 'on'} />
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
            {showsLines ? <p aria-hidden="true">{linesText(formatNumber)}</p> : null}
            <MatrixNumbers matrix={matrix} ready={widget.matrices} isFixed={widget.fixedMatrix} locale={locale} onChange={change} />
          </>
        }
      >
        {widget.fixedMatrix ? null : <MatrixSliders matrix={matrix} known={[widget.matrix, ...widget.matrices]} locale={locale} onChange={change} />}
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
