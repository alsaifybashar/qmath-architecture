import type { Pair } from './compute.js';

export type Point = readonly number[];
/** The points p with n · p = d. */
export interface Sheet {
  n: Point;
  d: number;
}

const dot = (u: Point, v: Point) => u.reduce((sum, n, i) => sum + n * (v[i] ?? 0), 0);
export const cross = ([a = 0, b = 0, c = 0]: Point, [x = 0, y = 0, z = 0]: Point) => [b * z - c * y, c * x - a * z, a * y - b * x];
const SMALL = 1e-9;

/** The part of a polygon on the side of the plane where n · p is at most d. */
export function cut(polygon: readonly Point[], { n, d }: Sheet): Point[] {
  return polygon.flatMap((p, i) => {
    const q = polygon[(i + 1) % polygon.length] ?? p;
    const [from, to] = [dot(n, p) - d, dot(n, q) - d];
    const way = from / (from - to);
    const meet = from < -SMALL !== to < -SMALL && Math.abs(from) > SMALL && Math.abs(to) > SMALL ? [p.map((x, j) => x + way * ((q[j] ?? 0) - x))] : [];
    return [...(from <= SMALL ? [p] : []), ...meet];
  });
}

const other = ({ n, d }: Sheet): Sheet => ({ n: n.map((x) => -x), d: -d });

/** The part of a plane inside the cube from -range to range. */
export function inCube({ n, d }: Sheet, range: number): Point[] {
  const size = dot(n, n);
  const middle = n.map((x) => (x * d) / size);
  const u = cross(n, Math.abs(n[0] ?? 0) < 0.9 * Math.sqrt(size) ? [1, 0, 0] : [0, 1, 0]);
  const v = cross(n, u);
  const far = (w: Point) => (10 * range) / Math.sqrt(dot(w, w));
  const square = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([s = 0, t = 0]) => middle.map((x, i) => x + s * far(u) * (u[i] ?? 0) + t * far(v) * (v[i] ?? 0)));
  return [0, 1, 2].flatMap((axis) => [1, -1].map((side): Sheet => ({ n: [0, 1, 2].map((i) => (i === axis ? side : 0)), d: range }))).reduce<Point[]>(cut, square);
}

const coincide = (one: Sheet, two: Sheet) => common([one, two]).kind === 'plane';

/** The pieces of the planes inside the cube, each cut by the others, so that they can be drawn from the back to the front. */
export function pieces(planes: readonly Sheet[], range: number): { plane: number; points: Point[] }[] {
  return planes.flatMap((plane, i) =>
    planes
      .reduce<Point[][]>((parts, by, j) => (i === j || coincide(plane, by) ? parts : parts.flatMap((part) => [cut(part, by), cut(part, other(by))])), [inCube(plane, range)])
      .filter((points) => points.length > 2)
      .map((points) => ({ plane: i, points })),
  );
}

/** Whether a point is in the picture; one on its edge is, also after rounding. */
export const isInside = (at: Point, range: number) => at.every((n) => Math.abs(n) <= range + SMALL);

/** The points that all planes share. */
export function common(planes: readonly Sheet[]): { kind: 'plane' | 'line' | 'none' } | { kind: 'point'; at: Point } {
  let rows = planes.map(({ n, d }) => [...n, d].map((x) => x / Math.sqrt(dot(n, n))));
  const pivots: number[] = [];
  for (let j = 0; j < 3; j++) {
    const at = pivots.length;
    const best = rows.slice(at).reduce((most, row, i) => (Math.abs(row[j] ?? 0) > Math.abs(rows[most]?.[j] ?? 0) ? i + at : most), at);
    const lead = rows[best];
    if (!lead || Math.abs(lead[j] ?? 0) < SMALL) continue;
    const row = lead.map((x) => x / (lead[j] ?? 1));
    rows[best] = rows[at] ?? row;
    rows[at] = row;
    rows = rows.map((old, i) => (i === at ? old : old.map((x, k) => x - (old[j] ?? 0) * (row[k] ?? 0))));
    pivots.push(j);
  }
  if (rows.slice(pivots.length).some((row) => Math.abs(row[3] ?? 0) > SMALL)) return { kind: 'none' };
  return pivots.length === 3 ? { kind: 'point', at: rows.slice(0, 3).map((row) => (row[3] ?? 0) + 0) } : { kind: pivots.length === 2 ? 'line' : 'plane' };
}

/** The line that two planes share, inside the cube; nothing when they are parallel or meet outside it. */
export function meeting(one: Sheet, two: Sheet, range: number): [Point, Point] | undefined {
  if (dot(cross(one.n, two.n), cross(one.n, two.n)) < SMALL * dot(one.n, one.n) * dot(two.n, two.n)) return undefined;
  const ends = inCube(one, range);
  if (ends.length < 3) return undefined;
  const on = cut(cut(ends, two), other(two));
  const [first] = on;
  if (!first) return undefined;
  const away = (p: Point) => p.reduce((sum, x, i) => sum + (x - (first[i] ?? 0)) ** 2, 0);
  const last = on.reduce((most, p) => (away(p) > away(most) ? p : most), first);
  return away(last) < SMALL ? undefined : [first, last];
}

/** How near a point is to the eye of `seenFrom`: it looks down by 30°. */
export function nearness([x = 0, y = 0, z = 0]: Point, degrees: number): number {
  const angle = (degrees * Math.PI) / 180;
  return z * Math.sin(Math.PI / 6) - (x * Math.sin(angle) + y * Math.cos(angle)) * Math.cos(Math.PI / 6);
}

/** The faces of the body that the vectors span from its middle: one for two vectors, six for three. */
export function faces([q = [], r = [], s]: readonly Point[]): Point[][] {
  const at = (a: number, b: number, c: number) => q.map((x, i) => a * x + b * (r[i] ?? 0) + c * (s?.[i] ?? 0));
  const round: Pair[] = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
  return s ? [1, -1].flatMap((side) => [round.map(([a, b]) => at(a, b, side)), round.map(([a, b]) => at(a, side, b)), round.map(([a, b]) => at(side, a, b))]) : [round.map(([a, b]) => at(a, b, 0))];
}
