import { useEffect, useId, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { renderInline } from '../markdown.js';
import { formatNumber, formatPoint, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import { arrowPath, SURFACE, tipLabels, type Matrix, type Pair } from './compute.js';
import { equals } from './describe.js';
import { keyMove, tidy, type Segment } from './linear.js';
import { placeNames } from './names.js';
import { LINE, Range, Slider } from './plot.js';

/** A vector that the student moves. `onMove` gets the new point and how far from it a line may still draw it in. */
export interface Handle {
  name: string;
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
  /** Whether the picture makes room for every name, for a view that already holds every vector. */
  isFitted?: boolean;
  handles?: readonly Handle[];
  /** Further lines in the picture that no name may stand on. */
  marks?: readonly Segment[];
  label: string;
  locale: RenderLocale;
  children: (svg: (point: Pair) => Pair) => ReactNode;
}

/** A square part of the plane with a grid, the names of the vectors and the handles that move them. */
export function Plane({ extent, grid = extent > 10 ? 5 : 1, arrows, isFitted = false, handles = [], marks = [], label, locale, children }: PlaneProps) {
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
  const fitted = isFitted ? tipLabels(tips, HALF) : undefined;
  const margin = fitted?.margin ?? MARGIN;
  // Where each name stood from its tip, so that it does not jump while a vector moves.
  const places = useRef<ReadonlyMap<string, Pair>>(new Map());
  const drawn = [...arrows.map(({ from = [0, 0], to }): Segment => [from, to]), ...marks];
  const names = fitted?.labels ?? placeNames(tips, drawn.map(([from, to]) => [svg(from), svg(to)]), HALF + MARGIN, places.current);
  useEffect(() => {
    places.current = new Map(names.flatMap(({ names: joined, at: [x, y] }) => joined.map((name): [string, Pair] => {
      const [left, top] = tips.find((tip) => tip.name === joined[0])?.at ?? [x, y];
      return [name, [x - left, y - top]];
    })));
  });
  const classOf = (name: string | undefined) => arrows.find((arrow) => arrow.name === name)?.className;
  const whole = 2 * (HALF + margin);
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
        <svg viewBox={`${-HALF - margin} ${-HALF - margin} ${whole} ${whole}`} role="img" aria-label={label} className="qm-widget-plane">
          <clipPath id={clip}>
            <rect x={-HALF} y={-HALF} width={2 * HALF} height={2 * HALF} />
          </clipPath>
          {lines.map((at) => (
            <path key={at} d={`M${at} ${-HALF}V${HALF}M${-HALF} ${at}H${HALF}`} strokeOpacity={at === 0 ? 1 : 0.25} {...LINE} className="qm-widget-axis" />
          ))}
          <g clipPath={isFitted ? undefined : `url(#${clip})`}>
            {children(svg)}
            {arrows.map((arrow, i) => (
              <Arrow key={i} {...arrow} svg={svg} />
            ))}
          </g>
          {names.map(({ names, at: [x, y] }) => (
            <text key={names[0]} x={x} y={fitted ? y : y + 6} textAnchor={fitted ? (x < 0 ? 'end' : 'start') : 'middle'} fontSize={20} fill="currentColor" className={classOf(names[0])}>
              {names.join(', ')}
            </text>
          ))}
        </svg>
        {handles.map((handle) => (
          <HandleKnob key={handle.name} {...handle} extent={extent} locale={locale} pointAt={pointAt} className={classOf(handle.name)} place={svg(handle.at).map((n) => `${(100 * (n + whole / 2)) / whole}%`)} />
        ))}
      </div>
      {count === 0 ? null : <Range x={[-extent, extent]} y={[-extent, extent]} locale={locale} />}
      {handles.length > 0 ? <p className="qm-widget-hint">{m.moveHint(handles.map(({ name }) => name).join(locale === 'sv' ? ' eller ' : ' or '))}</p> : null}
    </>
  );
}

/** HTML on top of the picture: it stays large enough for a finger, and only on it does a swipe not scroll the page. */
function HandleKnob({ name, at, onMove, extent, locale, pointAt, className = '', place: [left, top] }: Handle & { className?: string | undefined; extent: number; locale: RenderLocale; pointAt: (e: PointerEvent) => Pair; place: string[] }) {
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
      aria-label={renderMessages(locale).vector(name)}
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

function Arrow({ to, from = [0, 0], svg, className, isDashed = false }: ArrowShape & { svg: (point: Pair) => Pair }) {
  const [, shaft = '', head = ''] = arrowPath(svg(from), svg(to)).split('M');
  if (shaft === '') return null;
  return (
    <g strokeWidth={isDashed ? 2 : 2.5} className={className}>
      <path d={`M${shaft}`} strokeDasharray={isDashed ? '6 4' : undefined} {...LINE} />
      <path d={`M${head}`} {...LINE} />
    </g>
  );
}

export const SQUARE: Pair[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** The matrix with its numbers and, when the student may change it, a slider for each entry. */
export function MatrixEntries({ matrix, first, ready = [], isFixed = false, locale, onChange }: { matrix: Matrix; first: Matrix; ready?: readonly Matrix[] | undefined; isFixed?: boolean; locale: RenderLocale; onChange: (matrix: Matrix) => void }) {
  const id = useId();
  const entries = matrix.flat();
  const limit = Math.max(3, ...[first, ...ready].flat(2).map((n) => Math.ceil(Math.abs(n))));
  const tex = (of: Matrix) => `\\begin{pmatrix} ${of.map((row) => row.map((n) => formatNumber(n, locale).replace(',', '{,}')).join(' & ')).join(' \\\\ ')} \\end{pmatrix}`;
  const m = renderMessages(locale);
  const letters = isFixed ? '' : '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} = ';
  const change = (i: number, value: number) => {
    const [a = 0, b = 0, c = 0, d = 0] = entries.map((old, j) => (i === j ? value : old));
    onChange([[a, b], [c, d]]);
  };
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
              aria-pressed={one.flat().every((n, j) => n === entries[j])}
              onClick={() => onChange(one)}
              dangerouslySetInnerHTML={{ __html: renderInline(`$${tex(one)}$`) }}
            />
          ))}
        </div>
      )}
      <p dangerouslySetInnerHTML={{ __html: renderInline(`$A = ${letters}${tex(matrix)}$`) }} />
      {isFixed ? null : entries.map((n, i) => <Slider key={i} name={'abcd'.charAt(i)} locale={locale} min={-limit} max={limit} value={n} onChange={(value) => change(i, value)} />)}
    </>
  );
}
