import type { Pair } from './compute.js';
import type { Segment } from './linear.js';

interface Box {
  at: Pair;
  size: Pair;
}

/** Whether a line crosses a box, which has `at` in its middle. */
function crosses([from, to]: Segment, { at, size }: Box): boolean {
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

const overlap = (a: Box, b: Box) => [0, 1].every((i) => Math.abs((a.at[i] ?? 0) - (b.at[i] ?? 0)) < ((a.size[i] ?? 0) + (b.size[i] ?? 0)) / 2);

/** From the middle of a handle to its name, in SVG units: past its ring and focus ring, also on a phone. */
const RING = 26;

/**
 * The middle of each name at the tip of its vector: outwards when there is room, or else where it is free of the arrows,
 * the handles and the other names, and always within ±edge. Names whose tips are too close to tell apart are joined.
 */
export function placeNames(tips: readonly { name: string; at: Pair; isHandle: boolean }[], arrows: readonly Segment[], edge: number): { names: string[]; at: Pair }[] {
  const groups: { names: string[]; tip: Pair; isHandle: boolean }[] = [];
  for (const { name, at, isHandle } of tips) {
    const near = groups.find(({ tip }) => Math.hypot(tip[0] - at[0], tip[1] - at[1]) < 14);
    if (near) {
      near.names.push(name);
      near.isHandle ||= isHandle;
    } else groups.push({ names: [name], tip: at, isHandle });
  }
  const rings = groups.filter(({ isHandle }) => isHandle).map(({ tip }): Box => ({ at: tip, size: [2 * RING - 4, 2 * RING - 4] }));
  const placed: Box[] = [];
  return groups.map(({ names, tip, isHandle }) => {
    // At font size 20 a letter is about 12 wide, and 22 high with a lowered digit.
    const size: Pair = [12 * [...names.join(', ')].length, 22];
    const outwards = Math.hypot(...tip) < 1 ? Math.PI / 4 : Math.atan2(-tip[1], tip[0]);
    let best: { box: Box; cost: number } | undefined;
    for (const extra of [0, 14, 28])
      for (let i = 0; i < 16; i++) {
        const turn = (i * Math.PI) / 8;
        const [x, y] = [Math.cos(outwards + turn), -Math.sin(outwards + turn)];
        const away = (isHandle ? RING : 6) + extra + Math.min(size[0] / 2 / Math.abs(x), size[1] / 2 / Math.abs(y));
        const box: Box = { at: [tip[0] + away * x, tip[1] + away * y], size };
        const isCut = [0, 1].some((j) => Math.abs(box.at[j] ?? 0) + (size[j] ?? 0) / 2 > edge);
        const cost =
          (isCut ? 1000 : 0) +
          300 * [...placed, ...rings].filter((other) => overlap(box, other)).length +
          100 * arrows.filter((arrow) => crosses(arrow, box)).length +
          10 * (1 - Math.cos(turn)) + extra;
        if (!best || cost < best.cost - 1e-9) best = { box, cost };
      }
    const box = best?.box ?? { at: tip, size };
    placed.push(box);
    return { names, at: box.at };
  });
}
