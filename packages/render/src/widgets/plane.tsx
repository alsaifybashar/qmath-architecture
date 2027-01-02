import { Children, useEffect, useId, useMemo, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { renderInline } from '../markdown.js';
import { formatNumber, formatPoint, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import { arrowShape, axisNumbers, SURFACE, tellsEnds, type Matrix, type Pair } from './compute.js';
import { equals } from './describe.js';
import { keyMove, tidy, type Segment } from './linear.js';
import { crosses, overlap, placeNames, type Box } from './names.js';
import { LINE, Range, Slider } from './plot.js';

/** A vector that the student moves. `onMove` gets the new point and how far from it a line may still draw it in. */
export interface Handle {
  name: string;
  /** What a screen reader calls it, when it is not a vector. */
  label?: string;
  at: Pair;
  onMove: (to: Pair, reach: number) => void;
}

/** An arrow from the origin, or between two points; its shaft is dashed when it only helps the eye. Its name stands at the tip, or beside the middle. */
export interface ArrowShape {
  name?: string;
  isNamedInMiddle?: boolean;
  from?: Pair;
  to: Pair;
  className?: string | undefined;
  isDashed?: boolean;
}

const HALF = SURFACE.size / 2;
/** Around a picture whose size is fixed, so that it does not change while a vector moves. */
const MARGIN = 32;

interface PlaneProps {
  extent: number;
  /** The distance between the lines; 0 for a picture of space, which has neither a grid nor a range. */
  grid?: number;
  /** Drawn in this order, on top of `children`. */
  arrows: readonly ArrowShape[];
  handles?: readonly Handle[];
  /** Further lines in the picture that no name may stand on. */
  marks?: readonly Segment[];
  /** Whether the extent changes while a slider moves: the range then stays in sight, so that its line does not come and go. */
  isMoving?: boolean;
  label: string;
  /** What the student can move, when the handles are not the tips of arrows. */
  hint?: string;
  locale: RenderLocale;
  children: (svg: (point: Pair) => Pair) => ReactNode;
}

/** A square part of the plane with a grid, the names of the vectors and the handles that move them. */
export function Plane({ extent, grid = extent > 10 ? 5 : 1, arrows, handles = [], marks = [], isMoving = false, label, hint, locale, children }: PlaneProps) {
  const clip = useId();
  const stage = useRef<HTMLDivElement>(null);
  const svg = ([x, y]: Pair): Pair => [(x / extent) * HALF, (-y / extent) * HALF];
  const count = grid === 0 ? 0 : 2 * Math.floor(extent / grid) + 1;
  const lines = Array.from({ length: count }, (_, i) => ((i - (count - 1) / 2) * grid * HALF) / extent);
  // The name of a vector that leaves the picture stands where it does.
  const inside = ([x, y]: Pair): Pair => {
    const beyond = Math.max(1, Math.abs(x) / extent, Math.abs(y) / extent);
    return [x / beyond, y / beyond];
  };
  const tips = arrows.flatMap(({ name, isNamedInMiddle, from = [0, 0], to }) => {
    if (name === undefined) return [];
    const at: Pair = isNamedInMiddle ? [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] : to;
    return [{ name, at: svg(inside(at)), isHandle: handles.some((handle) => handle.name === name) }];
  });
  // Where each name stood from its tip, so that it does not jump while a vector moves.
  const places = useRef<ReadonlyMap<string, Pair>>(new Map());
  const drawn = [...arrows.map(({ from = [0, 0], to }): Segment => [from, to]), ...marks];
  const segments = drawn.map(([from, to]): Segment => [svg(from), svg(to)]);
  const names = placeNames(tips, segments, HALF + MARGIN, places.current);
  useEffect(() => {
    places.current = new Map(names.flatMap(({ names: joined, at: [x, y] }) => joined.map((name): [string, Pair] => {
      const [left, top] = tips.find((tip) => tip.name === joined[0])?.at ?? [x, y];
      return [name, [x - left, y - top]];
    })));
  });
  const classOf = (name: string | undefined) => arrows.find((arrow) => arrow.name === name)?.className;
  const whole = 2 * (HALF + MARGIN);
  const ticks = useMemo(() => (grid === 0 ? [] : axisNumbers(-extent, extent, 2 * HALF, locale, (characters) => 11 * characters + 10, grid)), [extent, grid, locale]);
  // No number stands under a name, a handle or a line.
  const taken: Box[] = [...names, ...handles.map(({ at }) => ({ at: svg(at), size: [40, 40] as const }))];
  const numbers = ticks
    .filter(({ at }) => at !== 0)
    .flatMap(({ at, text }) => {
      const [width, [x, y]] = [12 * text.length, svg([at, at])];
      return [
        { text, x, y: 4, dy: '1em', anchor: 'middle' as const, box: { at: [x, 16], size: [width, 24] } as Box },
        { text, x: -8, y, dy: '0.35em', anchor: 'end' as const, box: { at: [-8 - width / 2, y], size: [width, 24] } as Box },
      ];
    })
    .filter(({ box: { at, size } }) => !taken.some((other) => overlap(other, { at, size })) && !segments.some((line) => crosses(line, { at, size: [size[0] + 6, size[1] + 6] })));
  /** The arrows that lie on this one from end to end, so that their directions agree too. None for an arrow too short for an outline, or for a dashed one, which only helps the eye. */
  const covering = ({ from = [0, 0], to, isDashed }: ArrowShape, others: readonly ArrowShape[]) => {
    const away = (a: Pair, b: Pair) => Math.hypot(a[0] - b[0], a[1] - b[1]) * (HALF / extent);
    return isDashed || away(from, to) < 40 ? [] : others.filter((other) => !other.isDashed && away(to, other.to) < 2 && away(from, other.from ?? [0, 0]) < 2);
  };
  const m = renderMessages(locale);
  /** The point of the plane under the mouse or finger. */
  const pointAt = (e: { clientX: number; clientY: number }): Pair => {
    const box = stage.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 1 };
    const unit = ((whole / box.width) * extent) / HALF;
    return [(e.clientX - box.left) * unit - (whole / 2 / HALF) * extent, (whole / 2 / HALF) * extent - (e.clientY - box.top) * unit];
  };
  const onClick = (e: MouseEvent) => {
    // The click that ends a drag belongs to its handle.
    if ((e.target as Element).closest('[role=slider]')) return;
    const to = pointAt(e);
    const away = ({ at }: Handle) => Math.hypot(at[0] - to[0], at[1] - to[1]);
    [...handles].sort((a, b) => away(a) - away(b))[0]?.onMove(tidy(to, extent), 0.1);
  };
  return (
    <>
      <div ref={stage} className="qm-widget-stage" onClick={handles.length > 0 ? onClick : undefined}>
        <svg viewBox={`${-whole / 2} ${-whole / 2} ${whole} ${whole}`} role="img" aria-label={label} className="qm-widget-plane">
          <clipPath id={clip}>
            <rect x={-HALF - 2} y={-HALF - 2} width={2 * HALF + 4} height={2 * HALF + 4} />
          </clipPath>
          {lines.map((at) => (
            <path key={at} d={`M${at} ${-HALF}V${HALF}M${-HALF} ${at}H${HALF}`} {...LINE} className={at === 0 ? 'qm-widget-axis' : 'qm-widget-grid'} />
          ))}
          <g clipPath={`url(#${clip})`}>{children(svg)}</g>
          {numbers.map(({ text, x, y, dy, anchor }) => (
            <text key={`${anchor} ${text}`} x={x} y={y} dy={dy} textAnchor={anchor} className="qm-widget-number">
              {text}
            </text>
          ))}
          <g clipPath={`url(#${clip})`}>
            {arrows.map((arrow, i) => (
              <Arrow key={i} {...arrow} svg={svg} above={covering(arrow, arrows.slice(i + 1)).length} isOnTop={covering(arrow, arrows.slice(0, i)).length > 0} />
            ))}
          </g>
          {names.map(({ names: [first = '', ...more], at: [x, y], size: [width, height] }) => (
            <g key={first} className={`qm-widget-name ${more.some((name) => classOf(name) !== classOf(first)) ? '' : (classOf(first) ?? '')}`}>
              <rect x={x - width / 2} y={y - height / 2} width={width} height={height} rx={height / 2} />
              <text x={x} y={y + 7} textAnchor="middle">
                {more.length === 0
                  ? first
                  : [first, ...more].map((name, i) => (
                      <tspan key={name} className={classOf(name)}>
                        {i === 0 ? name : `, ${name}`}
                      </tspan>
                    ))}
              </text>
            </g>
          ))}
        </svg>
        {handles.map((handle) => (
          <HandleKnob key={handle.name} {...handle} extent={extent} locale={locale} pointAt={pointAt} className={classOf(handle.name)} place={svg(handle.at).map((n) => `${(100 * (n + whole / 2)) / whole}%`)} />
        ))}
      </div>
      {count === 0 ? null : <Range x={[-extent, extent]} y={[-extent, extent]} isOnAxes={tellsEnds(ticks, [-extent, extent], locale)} isMoving={isMoving} locale={locale} />}
      {handles.length > 0 ? <p className="qm-widget-hint">{hint ?? m.moveHint(handles.map(({ name }) => name).join(locale === 'sv' ? ' eller ' : ' or '))}</p> : null}
    </>
  );
}

/** HTML on top of the picture: it stays large enough for a finger, and only on it does a swipe not scroll the page. */
function HandleKnob({ name, label, at, onMove, extent, locale, pointAt, className = '', place: [left, top] }: Handle & { className?: string | undefined; extent: number; locale: RenderLocale; pointAt: (e: PointerEvent) => Pair; place: string[] }) {
  // From the finger to the tip, so that the vector does not jump when it is taken hold of.
  const hold = useRef<Pair | undefined>(undefined);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = pointAt(e);
    hold.current = [at[0] - x, at[1] - y];
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!hold.current) return;
    const [x, y] = pointAt(e);
    onMove(tidy([x + hold.current[0], y + hold.current[1]], extent), 0.1);
  };
  const letGo = () => (hold.current = undefined);
  const onKeyDown = (e: KeyboardEvent) => {
    // On a slider these keys belong to it, not to the page.
    if (e.key === 'Home' || e.key === 'End') e.preventDefault();
    const to = e.altKey || e.ctrlKey || e.metaKey ? undefined : keyMove(at, e.key, e.shiftKey, extent);
    if (!to) return;
    e.preventDefault();
    // Smaller than the shortest step across a line, or a key could not leave it.
    onMove(to, 0.03);
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label ?? renderMessages(locale).vector(name)}
      aria-valuemin={-extent}
      aria-valuemax={extent}
      aria-valuenow={Number(at[0].toFixed(3))}
      aria-valuetext={`${name} ${equals(...at)} ${formatPoint(at, locale, sayNumber)}`}
      className={`qm-widget-handle ${className}`}
      style={{ left, top }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onKeyDown={onKeyDown}
    />
  );
}

/** Lines across the picture. */
export const Lines = ({ segments, svg }: { segments: readonly Segment[]; svg: (point: Pair) => Pair }) => segments.map((line, i) => <polyline key={i} points={line.map((p) => svg(p).join(',')).join(' ')} {...LINE} />);

/** `above` counts the arrows that cover this one: it is then so much wider that it shows around them, with a gap between, and so not by its colour alone. All end at the same tip. */
function Arrow({ to, from = [0, 0], svg, className, isDashed = false, above, isOnTop }: ArrowShape & { svg: (point: Pair) => Pair; above: number; isOnTop: boolean }) {
  return [...(isOnTop ? [{ wider: 14 * above + 6, colour: 'qm-widget-gap' }] : []), { wider: 14 * above, colour: className }].map(({ wider, colour }, i) => {
    const shape = arrowShape(svg(from), svg(to), wider);
    return shape ? (
      <g key={i} strokeWidth={isDashed ? 2.5 : 4 + wider} className={colour}>
        <path d={shape.shaft} strokeDasharray={isDashed ? '8 5' : undefined} {...LINE} {...(wider > 0 ? { vectorEffect: undefined } : {})} />
        <path d={shape.head} fill="currentColor" />
      </g>
    ) : null;
  });
}

/** The picture with its controls below it, and the result after them, or beside the picture when there is room. The picture stays in view while they pass on a phone (figures.css). */
export function Sides({ picture, result, children }: { picture: ReactNode; result: ReactNode; children?: ReactNode }) {
  return (
    <div className="qm-widget-sides">
      <div>{picture}</div>
      {Children.toArray(children).length > 0 ? <div>{children}</div> : null}
      <div>{result}</div>
    </div>
  );
}

export const SQUARE: Pair[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** How far the slider of an entry goes. */
export const entryLimit = (matrices: readonly Matrix[]) => Math.max(3, ...matrices.flat(2).map((n) => Math.ceil(Math.abs(n))));

const brackets = (rows: readonly (readonly number[])[], locale: RenderLocale) => `\\begin{pmatrix} ${rows.map((row) => row.map((n) => formatNumber(n, locale).replace(',', '{,}')).join(' & ')).join(' \\\\ ')} \\end{pmatrix}`;

/** The matrix times the vector with the numbers of this moment, each vector in the colour of its arrow. Until A has moved the vector, the answer is left open. The text of the figure says the same. */
export function Product({ name, matrix, vector, image, isOpen, imageClass, locale }: { name: string; matrix: Matrix; vector: Pair; image: Pair; isOpen: boolean; imageClass: string; locale: RenderLocale }) {
  const part = (tex: string, className?: string) => <span className={className} dangerouslySetInnerHTML={{ __html: renderInline(`$${tex}$`) }} />;
  const column = (v: Pair) => brackets(v.map((n) => [n]), locale);
  return (
    <p className={`qm-widget-product ${isOpen ? 'qm-widget-product-open' : ''}`} aria-hidden="true">
      {part(`A${name} =`)}
      {part(brackets(matrix, locale))}
      {part(column(vector), 'qm-widget-vector')}
      {part(equals(...matrix.flat(), ...vector, ...image) === '=' ? '=' : '\\approx')}
      {part(column(image), imageClass)}
    </p>
  );
}

/** The matrix with its numbers, and the ready-made ones to choose from. */
export function MatrixNumbers({ name = 'A', matrix, ready = [], isFixed, locale, onChange }: { name?: string; matrix: Matrix; ready?: readonly Matrix[] | undefined; isFixed: boolean; locale: RenderLocale; onChange: (matrix: Matrix) => void }) {
  const id = useId();
  const tex = (of: Matrix) => brackets(of, locale);
  const m = renderMessages(locale);
  const sign = equals(...matrix.flat()) === '=' ? '=' : '\\approx';
  const letters = isFixed ? '' : '= \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} ';
  return (
    <>
      {ready.length === 0 ? null : (
        <div role="group" aria-labelledby={id} className="qm-widget-ready">
          <p id={id}>{m.readyMatrices}</p>
          {ready.map((one, i) => (
            <button
              key={i}
              type="button"
              aria-label={m.readyMatrix(formatPoint(one[0], locale, sayNumber), formatPoint(one[1], locale, sayNumber))}
              aria-pressed={String(one) === String(matrix)}
              onClick={() => onChange(one)}
              dangerouslySetInnerHTML={{ __html: renderInline(`$${tex(one)}$`) }}
            />
          ))}
        </div>
      )}
      <p className={isFixed ? undefined : 'qm-widget-formula'} dangerouslySetInnerHTML={{ __html: renderInline(`$${name} ${letters}${sign} ${tex(matrix)}$`) }} />
    </>
  );
}

/** A slider for each entry of the matrix; `known` are the author's matrices, which the sliders must reach. */
export function MatrixSliders({ matrix, known, locale, onChange }: { matrix: Matrix; known: readonly Matrix[]; locale: RenderLocale; onChange: (matrix: Matrix) => void }) {
  const limit = entryLimit(known);
  const entries = matrix.flat();
  const change = (i: number, value: number) => {
    const [a = 0, b = 0, c = 0, d = 0] = entries.map((old, j) => (i === j ? value : old));
    onChange([[a, b], [c, d]]);
  };
  return (
    <div className="qm-widget-sliders">
      {entries.map((n, i) => (
        <Slider key={i} name={'abcd'.charAt(i)} locale={locale} min={-limit} max={limit} value={n} onChange={(value) => change(i, value)} />
      ))}
    </div>
  );
}
