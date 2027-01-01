import type { Pair } from './compute.js';
import type { Segment } from './linear.js';

export interface Box {
  at: Pair;
  size: Pair;
}

/** Whether a line crosses a box, which has `at` in its middle. */
export function crosses([from, to]: Segment, { at, size }: Box): boolean {
  let [enter, leave] = [0, 1];
  for (const i of [0, 1] as const) {
    const run = to[i] - from[i];
    const [low, high] = [at[i] - size[i] / 2 - from[i], at[i] + size[i] / 2 - from[i]];
    if (Math.abs(run) < 1e-9) {
      if (low > 0 || high < 0) return false;
      continue;
    }
    enter = Math.max(enter, Math.min(low / run, high / run));
    leave = Math.min(leave, Math.max(low / run, high / run));
  }
  return enter <= leave;
}

/** Whether two lines cross. */
function cut([a, b]: Segment, [c, d]: Segment): boolean {
  const side = ([[x, y], [toX, toY]]: Segment, [px, py]: Pair) => (toX - x) * (py - y) - (toY - y) * (px - x);
  return side([a, b], c) * side([a, b], d) < 0 && side([c, d], a) * side([c, d], b) < 0;
}

export const overlap = (a: Box, b: Box) => [0, 1].every((i) => Math.abs((a.at[i] ?? 0) - (b.at[i] ?? 0)) < ((a.size[i] ?? 0) + (b.size[i] ?? 0)) / 2);

/** The chip of a name, in SVG units, with a letter about 11 wide and room for a lowered digit. A mark above a letter takes no room. */
export const chip = (names: readonly string[]): Pair => [11 * [...names.join(', ').replace(/\p{M}/gu, '')].length + 18, 28];

/** Whether two tips are too close to tell apart. */
export const meet = (a: Pair, b: Pair) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 14;

/** From the middle of a handle to its name, in SVG units: past its ring and focus ring, also on a phone. */
const RING = 26;

/**
 * The middle of each name at the tip of its vector: outwards when there is room, or else where it is free of the arrows,
 * the handles, the other names and the tips of other vectors, and always within ±edge. Names whose tips are too close to
 * tell apart are joined. `last` holds where a name stood from its tip: the further it would have to go, the more it stays.
 */
export function placeNames(tips: readonly { name: string; at: Pair; isHandle: boolean }[], arrows: readonly Segment[], edge: number, last: ReadonlyMap<string, Pair> = new Map()): (Box & { names: string[] })[] {
  const groups: { names: string[]; tip: Pair; isHandle: boolean }[] = [];
  for (const { name, at, isHandle } of tips) {
    const near = groups.find(({ tip }) => meet(tip, at));
    if (near) {
      near.names.push(name);
      near.isHandle ||= isHandle;
    } else groups.push({ names: [name], tip: at, isHandle });
  }
  // The name of a handle has the fewest places to go.
  groups.sort((a, b) => Number(b.isHandle) - Number(a.isHandle));
  const rings = groups.filter(({ isHandle }) => isHandle).map(({ tip }): Box => ({ at: tip, size: [2 * RING - 4, 2 * RING - 4] }));
  const placed: Box[] = [];
  return groups.map(({ names, tip, isHandle }) => {
    const size = chip(names);
    const outwards = Math.hypot(...tip) < 1 ? Math.PI / 4 : Math.atan2(-tip[1], tip[0]);
    const stood = last.get(names[0] ?? '');
    let best: { box: Box; cost: number } | undefined;
    for (const extra of isHandle ? [0] : [0, 14, 28, 42])
      for (let i = 0; i < 32; i++) {
        const turn = (i * Math.PI) / 16;
        const [x, y] = [Math.cos(outwards + turn), -Math.sin(outwards + turn)];
        const away = (isHandle ? RING : 6) + extra + Math.min(size[0] / 2 / Math.abs(x), size[1] / 2 / Math.abs(y));
        const box: Box = { at: [tip[0] + away * x, tip[1] + away * y], size };
        const isCut = [0, 1].some((j) => Math.abs(box.at[j] ?? 0) + (size[j] ?? 0) / 2 > edge);
        // From just beside the tip, where its own arrow ends, to the name.
        const way: Segment = [[tip[0] + 6 * x, tip[1] + 6 * y], box.at];
        const off = ([a, b]: Pair) => Math.hypot(box.at[0] - a, box.at[1] - b);
        const jump = stood ? Math.hypot(away * x - stood[0], away * y - stood[1]) : 0;
        const cost =
          (isCut ? 1000 : 0) +
          900 * [...placed, ...rings].filter((other) => overlap(box, other)).length +
          150 * arrows.filter((arrow) => crosses(arrow, box)).length +
          // On the far side of another arrow it would seem to be the name of that one.
          50 * arrows.filter((arrow) => cut(arrow, way)).length +
          50 * groups.filter((other) => other.tip !== tip && off(other.tip) < off(tip)).length +
          // Squared, so that a name glides back in small steps, but less than standing on an arrow.
          Math.min(140, 0.1 * jump ** 2) +
          10 * (1 - Math.cos(turn)) + extra;
        if (!best || cost < best.cost - 1e-9) best = { box, cost };
      }
    const box = best?.box ?? { at: tip, size };
    placed.push(box);
    return { names, ...box };
  });
}
