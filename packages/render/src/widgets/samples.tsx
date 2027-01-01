import { useMemo } from 'react';
import type { RenderLocale } from '../messages.js';
import { PLOT } from './compute.js';
import { CURVES, Mark, Plot } from './plot.js';

const PER_VALUE = 20;
/** Where a curve over `size` values is calculated: from half a step before the first to half a step after the last. */
export const samplePoints = (size: number) => Array.from({ length: PER_VALUE * size + 1 }, (_, i) => i / PER_VALUE - 0.5);

/** Values at 0, 1, 2, …, each with a line to it that starts at `from`, and a curve. */
export function Samples({ values, curve, from, yMin, yMax, label, locale }: { values: readonly number[]; curve: (k: number) => number; from: (k: number) => number; yMin: number; yMax: number; label: string; locale: RenderLocale }) {
  const size = values.length;
  const xs = useMemo(() => samplePoints(size), [size]);
  const sx = (x: number) => ((x + 0.5) / size) * PLOT.width;
  const sy = (y: number) => ((yMax - y) / (yMax - yMin)) * PLOT.height;
  const d = xs.map((x, i) => `${i === 0 ? 'M' : 'L'}${sx(x).toFixed(1)} ${sy(curve(x)).toFixed(1)}`).join('');
  return (
    <Plot plot={{ d, yMin, yMax, sx, sy }} name="k" xMin={-0.5} xMax={size - 0.5} label={label} locale={locale}>
      {values.map((value, k) => (
        <g key={k}>
          <line x1={sx(k)} x2={sx(k)} y1={sy(value)} y2={sy(from(k))} stroke="currentColor" className={CURVES[1]?.className} />
          <Mark x={sx(k)} y={sy(value)} className={CURVES[1]?.className} hollow />
        </g>
      ))}
    </Plot>
  );
}
