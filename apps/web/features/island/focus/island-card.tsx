'use client';

import { useEffect, useRef } from 'react';
import { useShown } from '../../../components/shell/module-status';
import type { Locale } from '../../../i18n/config';
import { Contained } from '../../exercises/contained';
import { layoutOf, type Island } from '../layout';
import { islandMessages } from '../messages';
import './focus.css';
import { HEIGHT, WIDTH, drawIsland } from './picture';
import { knowStudent, loadIsland, useStudy } from './store';

function Picture({ island, label }: { island: Island; label: string }) {
  const { biome, weekStart, topics, level } = island;
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => canvas.current?.getContext('2d')?.putImageData(new ImageData(drawIsland(layoutOf({ biome, weekStart, topics }, level)), WIDTH), 0, 0), [biome, weekStart, topics, level]);
  return <canvas ref={canvas} width={WIDTH} height={HEIGHT} role="img" aria-label={label} />;
}

/** For the dashboard: a still picture of the island, the level and today's XP. Not there until gamification answers. */
export function IslandCard({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  return useShown('gamification') ? (
    <Contained fallback={null}>
      <Card locale={locale} owner={owner} />
    </Contained>
  ) : null;
}

function Card({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const m = islandMessages(locale);
  const { island } = useStudy();
  useEffect(() => {
    knowStudent(owner);
    void loadIsland();
  }, [owner]);
  if (!island) return null;
  const { level, xp, xpPerLevel, today } = island;
  return (
    <section className="qm-card qm-island-card" aria-labelledby="qm-island-card">
      <Picture island={island} label={m.picture(level)} />
      <div>
        <h2 id="qm-island-card">{m.heading}</h2>
        <p>
          <span className="qm-island-card-level">{m.level(level)}</span> {m.weekXp(xp)}
        </p>
        <p>
          {m.today}: {m.todayXp(today.xp, xpPerLevel)}
        </p>
        <progress value={Math.min(today.xp, xpPerLevel)} max={xpPerLevel} aria-label={m.today} />
        <p className="qm-actions">
          <a className="qm-button qm-button-secondary" href={`/${locale}/island`}>
            {m.toIsland}
          </a>
        </p>
      </div>
    </section>
  );
}
