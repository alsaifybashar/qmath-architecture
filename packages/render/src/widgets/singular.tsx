'use client';

import { useMemo, useState } from 'react';
import { formatNumber, formatPoint, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { SingularWidget } from './registry.js';
import { applyMatrix, type Matrix, type Pair } from './compute.js';
import { describeSingular, equals, roomFor } from './describe.js';
import { lattice, singularValues, toLine } from './linear.js';
import { Caption } from './caption.js';
import { Lines, MatrixNumbers, MatrixSliders, Plane, Product, Sides } from './plane.js';
import { Player, useStory } from './player.js';
import { LINE, Values } from './plot.js';
import { hasCome, IDENTITY, keysOf, mixMatrix, momentAt, turnTo } from './story.js';

const CIRCLE = Array.from({ length: 90 }, (_, i): Pair => [Math.cos((i * Math.PI) / 45), Math.sin((i * Math.PI) / 45)]);

const unit = ([a, b]: Pair): Pair => [a / Math.hypot(a, b), b / Math.hypot(a, b)];

/** A unit vector x and Ax: the student moves x around the circle until Ax is longest or shortest. Ax is drawn to both directions, so that the numbers are right there. */
export default function Singular({ widget, locale }: { widget: SingularWidget; locale: RenderLocale }) {
  const [ownMatrix, setMatrix] = useState<Matrix>(widget.matrix);
  const [ownX, setX] = useState<Pair>([1, 0]);
  const { range } = widget;
  const says = widget.story ?? [];
  const story = useStory(says.length);
  const keys = useMemo(() => {
    const given = keysOf({ direction: [1, 0] as Pair, apply: false }, widget.story ?? [], { apply: false });
    return given.map((key) => ({ ...key, direction: unit(key.direction) })) as typeof given;
  }, [widget]);
  const moment = story.isTold ? momentAt(keys, story.at) : undefined;
  const matrix = moment ? widget.matrix : ownMatrix;
  const { values, lines } = useMemo(() => singularValues(matrix), [matrix]);
  const x = moment ? turnTo(moment.from.direction, moment.to.direction, moment.part) : ownX;
  const isApplied = moment?.to.apply === true && moment.part < 1;
  const now = isApplied ? mixMatrix(IDENTITY, matrix, moment.part) : matrix;
  const gridShare = !moment ? 0 : moment.to.apply ? 1 : moment.from.apply ? 1 - moment.part : 0;
  const knowsImage = !moment || hasCome(keys, moment, 'apply');
  const text = (format: typeof formatNumber) => (knowsImage ? describeSingular(matrix, x, values, range, locale, format) : `x ${equals(...x)} ${formatPoint(x, locale, format)}`);
  const said = story.heard(text(sayNumber));
  /** What the student changes starts from what they see. */
  const take = () => {
    if (!story.isTold) return;
    story.leave();
    setMatrix(matrix);
    setX(x);
  };
  const change = (next: Matrix) => (take(), setMatrix(next));
  const move = (to: Pair, reach: number) => {
    // An arrow key moves x by up to a tenth: with less reach it could pass over a direction, and with more never leave it.
    take();
    if (Math.hypot(...to) > 0) setX(unit(toLine(unit(to), lines, Math.max(reach, 0.05), range)));
  };
  return (
    <figure className="qm-widget">
      <p>{renderMessages(locale).singularOf}</p>
      <Sides
        result={
          <>
            <Values seen={text(formatNumber)} said={said} room={roomFor.singular(locale)} />
            {says.length === 0 ? null : <Product name="x" matrix={matrix} vector={x} image={applyMatrix(matrix, x)} isOpen={!knowsImage} imageClass="qm-widget-mark" locale={locale} />}
            {says.length > 0 && widget.fixedMatrix && widget.matrices.length === 0 ? null : <MatrixNumbers matrix={matrix} ready={widget.matrices} isFixed={widget.fixedMatrix} locale={locale} onChange={change} />}
          </>
        }
        picture={
          <Plane
            extent={range}
            locale={locale}
            label={said}
            arrows={[
              ...(knowsImage ? [{ name: 'Ax', to: applyMatrix(matrix, x), className: 'qm-widget-mark' }] : []),
              ...(isApplied ? [{ to: applyMatrix(now, x), className: 'qm-widget-mark' }] : []),
              { name: 'x', to: x, className: 'qm-widget-vector' },
            ]}
            handles={[{ name: 'x', at: x, onMove: move }]}
          >
            {(svg) => {
              const points = (corners: Pair[]) => corners.map((p) => svg(p).join(',')).join(' ');
              return (
                <>
                  {gridShare > 0 ? (
                    <g className="qm-widget-moved" opacity={gridShare}>
                      <Lines segments={lattice([now[0][0], now[1][0]], [now[0][1], now[1][1]], range)} svg={svg} />
                    </g>
                  ) : null}
                  {[...(knowsImage ? [matrix] : []), ...(isApplied ? [now] : [])].map((one, i) => (
                    <polygon key={i} points={points(CIRCLE.map((p) => applyMatrix(one, p)))} fill="currentColor" fillOpacity={0.2} stroke="currentColor" className="qm-widget-shape" />
                  ))}
                  <polygon points={points(CIRCLE)} strokeDasharray="6 4" {...LINE} />
                </>
              );
            }}
          </Plane>
        }
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        {widget.fixedMatrix ? null : <MatrixSliders matrix={matrix} known={[widget.matrix, ...widget.matrices]} locale={locale} onChange={change} />}
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
