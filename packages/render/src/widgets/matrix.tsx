'use client';

import { useMemo, useState } from 'react';
import { formatNumber, formatPoint, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { MatrixWidget, TransformWidget } from './registry.js';
import { applyMatrix, matrixView, type Matrix as Entries, type Pair } from './compute.js';
import { describeAreaChange, describeColumns, describeMatrix, longest, movedVectors } from './describe.js';
import { lattice, through, type Segment } from './linear.js';
import { Caption } from './caption.js';
import { entryLimit, Lines, MatrixNumbers, MatrixSliders, Plane, Sides, SQUARE } from './plane.js';
import { Player, useStory } from './player.js';
import { digits, LINE, Values } from './plot.js';
import { keysOf, momentAt, moveMatrix } from './story.js';

/**
 * What a 2×2 matrix does to the unit square, the base vectors and the author's vectors; the student changes its entries.
 * As `transform` it also moves the grid of the plane, tells the change of area, keeps the view and lets the vectors be moved.
 */
export default function Matrix({ widget, locale }: { widget: MatrixWidget | TransformWidget; locale: RenderLocale }) {
  const [ownMatrix, setMatrix] = useState<Entries>(widget.matrix);
  const [ownVectors, setVectors] = useState<Pair[]>(widget.vectors);
  const plane = widget.type === 'transform' ? widget : undefined;
  const says = plane?.story ?? [];
  const story = useStory(says.length);
  const keys = useMemo(() => keysOf({ matrix: widget.matrix }, (widget.type === 'transform' ? widget.story : undefined) ?? [], {}), [widget]);
  const moment = story.isTold ? momentAt(keys, story.at) : undefined;
  const matrix = moment ? moveMatrix(moment.from.matrix, moment.to.matrix, moment.part) : ownMatrix;
  const vectors = moment ? widget.vectors : ownVectors;
  /** What the student changes starts from what they see. */
  const take = (next: { matrix?: Entries; vectors?: Pair[] }) => {
    if (story.isTold) story.leave();
    setMatrix(next.matrix ?? matrix);
    setVectors(next.vectors ?? vectors);
  };
  const change = (next: Entries) => take({ matrix: next });
  const basis = plane?.basis;
  // On the way to the matrix of the text, this one is not yet that one.
  const letter = plane?.name ?? (basis ? 'M' : 'A');
  const moved = movedVectors(matrix, vectors, basis, plane?.names);
  const shape = basis ? SQUARE.map(([s, t]): Pair => [s * basis[0][0] + t * basis[1][0], s * basis[0][1] + t * basis[1][1]]) : SQUARE;
  const image = shape.map((p) => applyMatrix(matrix, p));
  const view = plane ? { extent: plane.range } : matrixView([...image, ...moved.flatMap(({ from, to }) => [from, to])]);
  const m = renderMessages(locale);
  const textOf = (matrix: Entries, vectors: readonly Pair[], format: typeof formatNumber) =>
    plane?.columns
      ? describeColumns(matrix, locale, format)
      : describeMatrix(matrix, vectors, locale, format, plane?.range, plane?.hideArea, basis, plane?.names) + (plane && !plane.hideArea ? `\n${describeAreaChange(matrix, locale, format)}` : '');
  const text = (format: typeof formatNumber) => textOf(matrix, vectors, format);
  const isFixed = plane?.fixedMatrix === true;
  const known = [widget.matrix, ...(plane?.matrices ?? []), ...keys.map((key) => key.matrix)];
  const far = entryLimit(known) - 0.1;
  // A matrix that mirrors, and vectors that leave the picture.
  const furthest = plane && !plane.fixedVectors ? vectors.map((): Pair => [plane.range - 0.1, 0.2]) : vectors;
  const room = longest([...(isFixed ? [...known, ...keys.slice(1).flatMap((key, i) => [0.3456, 0.7654].map((part) => moveMatrix(keys[i]?.matrix ?? key.matrix, key.matrix, part)))] : [[[-far, -far], [-far, far - 0.3]] as const]), matrix].map((one) => textOf(one, furthest, formatNumber)));
  const said = story.heard(text(sayNumber));
  const rows = matrix.map((row) => formatPoint(row, locale, sayNumber)) as [string, string];
  const mark = (i: number) => (i < 2 ? undefined : 'qm-widget-mark');
  const own = basis ? [] : moved.slice(2);
  const [e1 = [0, 0], e2 = [0, 0]] = moved.map(({ to }): Pair => to);
  return (
    <figure className="qm-widget">
      {plane ? <p>{plane.intro?.[locale] ?? (basis ? m.basisOf : m.transformOf(letter))}</p> : null}
      <Sides
        result={
          <>
            <Values seen={text(formatNumber)} said={said} room={room} />
            <MatrixNumbers name={letter} matrix={matrix} ready={plane?.matrices} isFixed={isFixed} locale={locale} onChange={change} />
          </>
        }
        picture={
          <Plane
            {...view}
            isMoving={!plane}
            locale={locale}
            label={plane ? said : `${m.matrixOf(...rows)} ${said}`}
            arrows={moved.flatMap(({ name, from, to }, i) => [
              ...(i < 2 ? [] : [{ to: from, ...(plane ? { name, className: 'qm-widget-vector' } : { className: 'qm-widget-mark', isDashed: true }) }]),
              { name: plane?.columns ? `v${digits(i + 1)}` : plane ? `${letter}${name}` : name, to, className: mark(i) },
            ])}
            marks={[shape, image].flatMap((shape) => shape.map((corner, i): Segment => [corner, shape[(i + 1) % 4] ?? corner]))}
            handles={plane && !plane.fixedVectors ? own.map(({ name, from }, i) => ({ name, at: from, onMove: (to) => take({ vectors: vectors.map((old, j) => (i === j ? to : old)) }) })) : []}
          >
            {(svg) => {
              const points = (corners: Pair[]) => corners.map((p) => svg(p).join(',')).join(' ');
              return (
                <>
                  {plane ? (
                    <g className="qm-widget-moved">
                      <Lines segments={lattice(e1, e2, plane.range)} svg={svg} />
                    </g>
                  ) : null}
                  {plane?.line ? (
                    <g className="qm-widget-mark" strokeDasharray="8 6">
                      <Lines segments={[through([0, 0], plane.line, plane.range)]} svg={svg} />
                    </g>
                  ) : null}
                  <polygon points={points(shape)} strokeDasharray="6 4" {...LINE} />
                  <polygon points={points(image)} fill="currentColor" fillOpacity={0.2} stroke="currentColor" className="qm-widget-shape" />
                </>
              );
            }}
          </Plane>
        }
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        {isFixed ? null : <MatrixSliders matrix={matrix} known={known} locale={locale} onChange={change} />}
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
