export type Point = [number, number];

/** One campus, made by docs/plans/study-map/build-campus.py from OpenStreetMap. Every walk is invented. */
export interface CampusMap {
  at: Point;
  buildings: { p: Point[][]; h: number; u: 0 | 1 }[];
  ground: Record<'green' | 'wood' | 'water' | 'hard', Point[][][]>;
  trees: Point[];
  roads: { p: Point[]; w: number }[];
  /** Closed walks with times from 0 to 1. */
  routes: { p: Point[]; t: number[] }[];
  names: { n: string; at: Point; h: number }[];
}

export interface Walk {
  path: Point[];
  times: number[];
}

/** Seconds for one round. */
export const ROUND = 130;

const between = (a: Point, b: Point, x: number): Point => [a[0] + (b[0] - a[0]) * x, a[1] + (b[1] - a[1]) * x];

/** Where a path is at a time; its times never go down. */
function at(path: readonly Point[], times: readonly number[], time: number): Point {
  const next = Math.max(1, times.findIndex((t) => t > time));
  const [a, b] = path.slice(next - 1, next + 1) as [Point, Point];
  const [from, to] = times.slice(next - 1, next + 1) as [number, number];
  return between(a, b, (time - from) / (to - from || 1));
}

/** Two rounds of a route from its own starting place, so that the trail never breaks where the round closes. */
export function walkOf({ p, t }: CampusMap['routes'][number], start: number): Walk {
  const next = Math.max(1, t.findIndex((v) => v > start));
  const from = at(p, t, start);
  const path = [from, ...p.slice(next), ...p.slice(1, next), from];
  const times = [0, ...t.slice(next).map((v) => v - start), ...t.slice(1, next).map((v) => v + 1 - start), 1];
  return { path: [...path, ...path.slice(1)], times: [...times, ...times.slice(1).map((v) => v + 1)].map((v) => v * ROUND) };
}

export const placeAt = ({ path, times }: Walk, time: number): Point => at(path, times, time);
