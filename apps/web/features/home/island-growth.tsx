'use client';

import { useEffect, useRef, useState } from 'react';
import type { Messages } from '../../i18n/messages';
import { HEIGHT, WIDTH, drawIsland } from '../island/focus/picture';
import { MAX_LEVEL, layoutOf } from '../island/layout';

/** An example week. The IDs choose the landmarks: a bell curve, a rising and a falling one. */
const WEEK: Parameters<typeof layoutOf>[0] = {
  biome: 'mountain',
  weekStart: '2026-12-28',
  topics: ['d', 'f', 'g'].map((topicId) => ({ topicId, xp: 80, strong: true })),
};

/** The level for a picture whose top is at `top`: 1 as it enters the screen from below, the last one when it is well in view. */
export function levelAt(top: number, screen: number): number {
  const progress = (0.85 - top / screen) / 0.6;
  return Math.min(MAX_LEVEL, Math.max(1, 1 + Math.floor(progress * MAX_LEVEL)));
}

/** A study island that grows as the visitor scrolls. It starts finished, and stays so with reduced motion. */
export function IslandGrowth({ m }: { m: Messages['home']['island'] }) {
  const [level, setLevel] = useState(MAX_LEVEL);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const follow = () => {
      if (canvas.current) setLevel(levelAt(canvas.current.getBoundingClientRect().top, innerHeight));
    };
    follow();
    addEventListener('scroll', follow, { passive: true });
    addEventListener('resize', follow);
    return () => {
      removeEventListener('scroll', follow);
      removeEventListener('resize', follow);
    };
  }, []);

  useEffect(() => {
    canvas.current?.getContext('2d')?.putImageData(new ImageData(drawIsland(layoutOf(WEEK, level)), WIDTH), 0, 0);
  }, [level]);

  return (
    <section className="qm-home-island" aria-labelledby="island-heading">
      <canvas ref={canvas} width={WIDTH} height={HEIGHT} role="img" aria-label={m.picture} />
      <div>
        <h2 id="island-heading">{m.heading}</h2>
        <p>{m.text}</p>
        <ul>
          {m.xp.map(({ what, points }) => (
            <li key={what}>
              <span>{what}</span> <strong>{points}</strong>
            </li>
          ))}
        </ul>
        <p className="qm-home-level">{m.level.replace('{level}', String(level)).replace('{max}', String(MAX_LEVEL))}</p>
        <progress value={level} max={MAX_LEVEL} aria-label={m.progress} />
      </div>
    </section>
  );
}
