import type { Matrix, Pair } from './compute.js';

/** One step moves for this long, and rests before the next one when the whole story plays. */
export const STEP_MS = 2600;
export const REST_MS = 1500;

/** The movement to step `step`: from the step before it, `part` of the way from 0 to 1. At 1 it is exactly `to`. */
export interface Moment<K> {
  step: number;
  from: K;
  to: K;
  part: number;
}

const ease = (t: number) => t * t * (3 - 2 * t);

/** Where the story is at `at`: step n stands at the whole number n, and between two of them the picture moves. */
export function momentAt<K>(keys: readonly [K, ...K[]], at: number): Moment<K> {
  const step = Math.min(keys.length - 1, Math.max(0, Math.ceil(at - 1e-9)));
  const to = keys[step] ?? keys[0];
  const way = at - (step - 1);
  return { step, to, from: keys[step - 1] ?? to, part: step === 0 || way >= 1 - 1e-9 ? 1 : ease(Math.max(0, way)) };
}

/** The state at each step: what a step does not name stays as it was. `flags` name what belongs to one step only. */
export function keysOf<S extends object, K extends object>(start: K, story: readonly S[], flags: Partial<K>): [K, ...K[]] {
  const keys: K[] = [];
  for (const step of story) keys.push({ ...start, ...keys.at(-1), ...flags, ...step });
  return [keys[0] ?? start, ...keys.slice(1)];
}

/** Whether the picture already has what a step with `flag` brings. A story without such a step has it from the start. */
export function hasCome<F extends string, K extends Partial<Record<F, boolean>>>(keys: readonly K[], { step, part }: Moment<K>, flag: F): boolean {
  return !keys.some((key) => key[flag]) || keys.slice(0, step).some((key) => key[flag]) || (keys[step]?.[flag] === true && part === 1);
}

export const mix = (from: number, to: number, part: number) => (part === 1 ? to : from + (to - from) * part);
export const mixAll = (from: readonly number[], to: readonly number[], part: number) => to.map((n, i) => mix(from[i] ?? n, n, part));
export const mixPair = ([a, b]: Pair, [c, d]: Pair, part: number): Pair => [mix(a, c, part), mix(b, d, part)];
export const mixMatrix = ([a, b]: Matrix, [c, d]: Matrix, part: number): Matrix => [mixPair(a, c, part), mixPair(b, d, part)];

/** v turned and stretched into w, the short way round. Half a turn goes anticlockwise. */
export function turnTo(v: Pair, w: Pair, part: number): Pair {
  if (part === 1) return w;
  const [long, short] = [Math.hypot(...v), Math.hypot(...w)];
  if (long === 0 || short === 0) return mixPair(v, w, part);
  const from = Math.atan2(v[1], v[0]);
  const across = (v[0] * w[1] - v[1] * w[0]) / (long * short);
  const along = v[0] * w[0] + v[1] * w[1];
  const turn = along < 0 && Math.abs(across) < 1e-9 ? Math.PI : Math.atan2(across * long * short, along);
  const [angle, size] = [from + turn * part, mix(long, short, part)];
  return [size * Math.cos(angle), size * Math.sin(angle)];
}

export const IDENTITY: Matrix = [[1, 0], [0, 1]];
