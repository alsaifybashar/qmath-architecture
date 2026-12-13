import type { Compiled } from '../expr.js';

export const PLOT = { width: 600, height: 360, samples: 300 } as const;

/**
 * Samples y = f(x) and returns an SVG path in a PLOT-sized box, with the y range taken from the finite values. The
 * path breaks at gaps and asymptotes (non-finite values or jumps taller than the box) instead of drawing across them.
 */
export function plotPath(f: Compiled, xMin: number, xMax: number, params: Record<string, number>): { d: string; yMin: number; yMax: number } {
  const xs = Array.from({ length: PLOT.samples + 1 }, (_, i) => xMin + ((xMax - xMin) * i) / PLOT.samples);
  const ys = xs.map((x) => f({ ...params, x }));
  const finite = ys.filter(Number.isFinite).sort((a, b) => a - b);
  // Clip the outer 2 % so one asymptote does not flatten the rest of the curve.
  let yMin = finite[Math.floor(finite.length * 0.02)] ?? -1;
  let yMax = finite[Math.ceil(finite.length * 0.98) - 1] ?? 1;
  if (yMax - yMin < 1e-9) [yMin, yMax] = [yMin - 1, yMax + 1];
  const sx = (x: number) => ((x - xMin) / (xMax - xMin)) * PLOT.width;
  const sy = (y: number) => PLOT.height - ((y - yMin) / (yMax - yMin)) * PLOT.height;
  let d = '';
  let previous: number | undefined;
  xs.forEach((x, i) => {
    const y = ys[i] ?? NaN;
    const py = sy(y);
    const visible = Number.isFinite(py) && Math.abs(py - PLOT.height / 2) < PLOT.height * 2;
    if (!visible) previous = undefined;
    else {
      d += `${previous === undefined || Math.abs(py - previous) > PLOT.height ? 'M' : 'L'}${sx(x).toFixed(1)} ${py.toFixed(1)}`;
      previous = py;
    }
  });
  return { d, yMin, yMax };
}

/** Where y = 0 (or x = 0) falls in the box, when it is inside it. */
export function axisAt(min: number, max: number, size: number, flip: boolean): number | undefined {
  if (min > 0 || max < 0) return undefined;
  const t = (0 - min) / (max - min);
  return (flip ? 1 - t : t) * size;
}

export const SURFACE = { size: 360, grid: 24 } as const;

/**
 * A wireframe of z = f(x, y) over [-range, range]², turned by `angle` radians about the z axis and seen from above
 * at a fixed tilt. Returns SVG polyline point lists (rows then columns); non-finite heights break a line.
 */
export function surfaceLines(f: Compiled, range: number, angle: number): string[] {
  const n = SURFACE.grid;
  const at = (i: number) => -range + (2 * range * i) / n;
  const z = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => f({ x: at(i), y: at(j) })));
  const finite = z.flat().filter(Number.isFinite);
  const zMax = Math.max(1e-9, ...finite.map(Math.abs));
  const scale = SURFACE.size / (4 * range);
  const [cos, sin, tilt] = [Math.cos(angle), Math.sin(angle), 0.5];
  const project = (i: number, j: number) => {
    const height = z[i]?.[j] ?? NaN;
    if (!Number.isFinite(height)) return undefined;
    const x = at(i) * cos - at(j) * sin;
    const y = at(i) * sin + at(j) * cos;
    return `${(SURFACE.size / 2 + x * scale).toFixed(1)},${(SURFACE.size / 2 + y * scale * tilt - (height / zMax) * range * scale).toFixed(1)}`;
  };
  const lines: string[] = [];
  const pushLine = (points: (string | undefined)[]) => {
    let run: string[] = [];
    for (const p of [...points, undefined]) {
      if (p !== undefined) {
        run.push(p);
        continue;
      }
      if (run.length > 1) lines.push(run.join(' '));
      run = [];
    }
  };
  for (let i = 0; i <= n; i++) pushLine(Array.from({ length: n + 1 }, (_, j) => project(i, j)));
  for (let j = 0; j <= n; j++) pushLine(Array.from({ length: n + 1 }, (_, i) => project(i, j)));
  return lines;
}
