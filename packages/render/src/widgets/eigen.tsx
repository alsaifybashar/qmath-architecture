'use client';

import { useMemo, useState } from 'react';
import { formatNumber, formatPoint, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { EigenWidget } from './registry.js';
import { applyMatrix, type Matrix, type Pair } from './compute.js';
import { describeEigen, describeEigenLines, equals, roomFor } from './describe.js';
import { arc, eigen, eigenState, isZero, lattice, missedAfter, onlyNears, through, toLine, turned, turnStep, type Segment } from './linear.js';
import { Caption } from './caption.js';
import { Lines, MatrixNumbers, MatrixSliders, Plane, Product, Sides, type ArrowShape } from './plane.js';
import { LINE, Verdict } from './plot.js';
import { Player, useStory } from './player.js';
import { buttonOf, hasCome, IDENTITY, keysOf, mixMatrix, mixPair, momentAt, turnTo } from './story.js';
import { useRun } from './use-run.js';

/** v and Av: the student moves v until both lie on one line. v is drawn to such a line, so that the numbers are right there. */
export default function Eigen({ widget, locale }: { widget: EigenWidget; locale: RenderLocale }) {
  const [ownMatrix, setMatrix] = useState<Matrix>(widget.matrix);
  const [ownV, setV] = useState<Pair>(widget.vector);
  const says = widget.story ?? [];
  const story = useStory(says.length);
  const keys = useMemo(() => keysOf({ matrix: widget.matrix, vector: widget.vector, apply: false }, widget.story ?? [], { apply: false }), [widget]);
  const moment = story.isTold ? momentAt(keys, story.at) : undefined;
  const matrix = moment ? mixMatrix(moment.from.matrix, moment.to.matrix, moment.part) : ownMatrix;
  const v = moment ? (widget.power && moment.from.apply && !moment.to.apply && moment.part < 1 ? moment.from.vector : turnTo(moment.from.vector, moment.to.vector, moment.part)) : ownV;
  /** While A moves the plane: the grid and v on their way from where they were. */
  const isApplied = moment?.to.apply === true && moment.part < 1;
  const now = isApplied ? mixMatrix(IDENTITY, matrix, moment.part) : matrix;
  const gridShare = !moment ? 0 : moment.to.apply ? 1 : moment.from.apply ? 1 - moment.part : 0;
  /** In the power method v is divided after each step: Av shrinks to the new v, whose own image comes with the next step. */
  const isPower = widget.power && keys.some((key) => key.apply);
  const isScaled = isPower && moment?.from.apply === true && !moment.to.apply && moment.part < 1;
  const knowsImage = !moment || (isPower && keys.slice(moment.to.apply ? moment.step : moment.step + 1).some((key) => key.apply) ? isScaled || (moment.to.apply && moment.part === 1) : hasCome(keys, moment, 'apply'));
  /** Lines that v does not lie on, however close the power method has brought it. */
  const [ownMissed, setMissed] = useState<Pair[]>([]);
  const missed = moment ? [] : ownMissed;
  const [showsLines, setShowsLines] = useState(false);
  const { isRunning, start, stop } = useRun();
  const m = renderMessages(locale);
  const { range } = widget;
  const goal = widget.intro?.[locale] ?? (widget.fixedVectors ? undefined : widget.power ? m.powerOf : m.eigenGoal);
  const found = useMemo(() => eigen(matrix), [matrix]);
  const comesClose = onlyNears(v, found.lines, missed);
  const state = eigenState(matrix, v, comesClose);
  const linesText = (format: typeof formatNumber) => (showsLines ? describeEigenLines(found, locale, format) : '');
  const text = (format: typeof formatNumber) => (knowsImage ? describeEigen(matrix, v, range, locale, format, comesClose) : `v ${equals(...v)} ${formatPoint(v, locale, format)}`);
  // While v turns, a screen reader keeps the last text; where v stops is then a change that it reads.
  const [before, setBefore] = useState('');
  const said = story.heard(isRunning ? before : `${text(sayNumber)}\n${linesText(sayNumber)}`.trimEnd());
  const imageClass = state.kind === 'on' ? 'qm-widget-shape' : 'qm-widget-mark';
  const arrows: ArrowShape[] = [
    ...(knowsImage ? [{ ...(isScaled ? {} : { name: 'Av' }), to: isScaled ? mixPair(state.image, moment.to.vector, moment.part) : state.image, className: imageClass }] : []),
    ...(isApplied ? [{ to: applyMatrix(now, v), className: 'qm-widget-mark' }] : []),
    { name: 'v', to: v, className: 'qm-widget-vector' },
  ];
  // The shorter of two arrows on one line lies on top, so that both are seen.
  const isShorter = Math.hypot(...state.image) < Math.hypot(...v);
  /** The angle between them, drawn inside both arrows. */
  const angle = !knowsImage ? [] : arc(v, state.image, Math.min(range / 4, 0.5 * Math.hypot(...v), 0.5 * Math.hypot(...state.image)));
  /** What the student changes starts from what they see. */
  const take = () => {
    stop();
    if (!story.isTold) return;
    story.leave();
    setMatrix(matrix);
    setV(v);
    setMissed([]);
  };
  /** One step of the power method. */
  const multiply = () => {
    if (isZero(state.image)) return;
    take();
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
  const change = (next: Matrix) => (take(), setMatrix(next));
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
            handles={widget.fixedVectors ? [] : [{ name: 'v', at: v, onMove: (to, reach) => (take(), setMissed([]), setV(toLine(to, found.lines, reach, range))) }]}
          >
            {(svg) => (
              <>
                {gridShare > 0 ? (
                  <g className="qm-widget-moved" opacity={gridShare}>
                    <Lines segments={lattice([now[0][0], now[1][0]], [now[0][1], now[1][1]], range)} svg={svg} />
                  </g>
                ) : null}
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
            <Verdict seen={text(formatNumber)} said={said} room={roomFor.eigen(locale)} isFound={knowsImage && state.kind === 'on'} />
            {says.length === 0 ? null : <Product name="v" matrix={matrix} vector={v} image={state.image} isOpen={!knowsImage} imageClass={imageClass} locale={locale} />}
            <p className="qm-widget-control">
              {widget.fixedVectors || (says.length > 0 && !widget.power) ? null : widget.power ? (
                <button type="button" className={buttonOf(widget)} onClick={multiply}>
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
            {says.length > 0 && widget.fixedMatrix && widget.matrices.length === 0 ? null : <MatrixNumbers matrix={matrix} ready={widget.matrices} isFixed={widget.fixedMatrix} locale={locale} onChange={change} />}
          </>
        }
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        {widget.fixedMatrix ? null : <MatrixSliders matrix={matrix} known={[widget.matrix, ...widget.matrices, ...keys.map((key) => key.matrix)]} locale={locale} onChange={change} />}
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
