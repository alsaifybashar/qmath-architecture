'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Locale } from '../../i18n/config';
import type { Messages } from '../../i18n/messages';
import { whenSeen } from './play';

const MAX = 2;
const STEP = 0.25;
/** Pixels per unit, the same on both axes, so the tangent looks as steep as the number says. */
const UNIT = 64;
const WIDTH = 6 * UNIT;
const HEIGHT = 5.5 * UNIT;
/** Once seen, the point runs left and back once, to show that it moves. It ends where it began. */
const GLIDE_MS = 2600;
export const glideAt = (part: number) => 1 - 1.25 * (1 - Math.cos(2 * Math.PI * part));
const px = (x: number) => WIDTH / 2 + x * UNIT;
const py = (y: number) => HEIGHT - UNIT - y * UNIT;

const CURVE = Array.from({ length: 49 }, (_, i) => -3 + i / 8)
  .map((x) => `${px(x)},${py(x * x)}`)
  .join(' ');

/** The nearest step inside the range. `+ 0` turns -0 into 0. */
export function snap(x: number): number {
  return Math.min(MAX, Math.max(-MAX, Math.round(x / STEP) * STEP)) + 0;
}

/** y = x² with a point to drag and its tangent. The slider is the control for the keyboard and screen readers; the drawing sets the same value. */
export function SlopeExplorer({ m, locale }: { m: Messages['home']['slope']; locale: Locale }) {
  const [chosen, setChosen] = useState(1);
  const [gliding, setGliding] = useState<number>();
  const svg = useRef<SVGSVGElement>(null);
  const stopGlide = useRef<() => void>(undefined);
  const [moved, setMoved] = useState(false);
  const x = gliding ?? chosen;
  const said = snap(x);
  const slope = 2 * x;
  const show = (n: number) => n.toLocaleString(locale).replace('-', '−');
  const sentence = m.sentence.replace('{x}', show(said)).replace('{slope}', show(2 * said));
  const tangent = (at: number) => py(x * x + slope * (at - x));

  useEffect(() => {
    if (!svg.current) return;
    let frame = 0;
    const unwatch = whenSeen(svg.current, () => {
      let began: number | undefined;
      const step = (now: number) => {
        began ??= now;
        const part = (now - began) / GLIDE_MS;
        setGliding(part < 1 ? glideAt(part) : undefined);
        if (part < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    });
    stopGlide.current = () => {
      unwatch?.();
      cancelAnimationFrame(frame);
      setGliding(undefined);
    };
    return () => {
      unwatch?.();
      cancelAnimationFrame(frame);
    };
  }, []);

  function move(to: number) {
    stopGlide.current?.();
    const next = snap(to);
    if (next === chosen) return;
    setChosen(next);
    setMoved(true);
  }

  function follow(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    move((((event.clientX - box.left) / box.width) * WIDTH - WIDTH / 2) / UNIT);
  }

  return (
    <section className="qm-card qm-slope" aria-labelledby="slope-heading">
      <h2 id="slope-heading">{m.heading}</h2>
      <svg
        ref={svg}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        aria-hidden="true"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          follow(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) follow(event);
        }}
      >
        <path className="qm-slope-axis" d={`M0 ${py(0)}H${WIDTH}M${px(0)} 0V${HEIGHT}`} />
        <polyline className="qm-slope-curve" points={CURVE} />
        <line className="qm-slope-tangent" x1={px(-3)} y1={tangent(-3)} x2={px(3)} y2={tangent(3)} />
        <circle className="qm-slope-halo" cx={px(x)} cy={py(x * x)} r="22" />
        <circle className="qm-slope-point" cx={px(x)} cy={py(x * x)} r="11" />
      </svg>
      <input type="range" min={-MAX} max={MAX} step={STEP} value={said} aria-label={m.slider} aria-valuetext={sentence} onFocus={() => stopGlide.current?.()} onChange={(event) => move(Number(event.target.value))} />
      <p className="qm-slope-sentence">{sentence}</p>
      <p className="qm-slope-hint" role="status">
        {moved ? m.pattern : m.prompt}
      </p>
    </section>
  );
}
