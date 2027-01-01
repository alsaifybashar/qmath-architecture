import type { ReactNode } from 'react';
import type { Locale } from '../../../i18n/config';
import { MAX_LEVEL, daysLeft, type Island } from '../layout';
import { islandMessages, type IslandMessages } from '../messages';
import './hero.css';

/** The level, how far it is to the next one and how long the week lasts, on glass over the island. The page gives it a place and a width, and can put more below. */
export function LevelPanel({ island, locale, children }: { island: Island; locale: Locale; children?: ReactNode }) {
  const m = islandMessages(locale);
  const { weekStart, level, xp, xpPerLevel, today } = island;
  const top = level >= MAX_LEVEL;
  const since = xp - (level - 1) * xpPerLevel;
  return (
    <div className="qm-frost qm-level-panel">
      <span className="qm-level-badge" aria-hidden="true">
        {level}
      </span>
      <p>
        <strong>{m.level(level)}</strong>
        {/* With the level steps below, the days stand there. */}
        {children ? null : <span>{m.daysLeft(daysLeft(weekStart, today.date))}</span>}
      </p>
      <p>{top ? m.highestLevel(xp) : m.toNextLevel(since, xpPerLevel, level + 1)}</p>
      <progress value={top ? xpPerLevel : since} max={xpPerLevel} aria-label={m.levelProgress} />
      {children}
    </div>
  );
}

/** Back and forth between the levels of a week, to see what the island had at each. `onShow` gets undefined for the present one. */
export function LevelSteps({ level, shown, onShow, m }: { level: number; shown: number; onShow: (level: number | undefined) => void; m: IslandMessages }) {
  const step = (to: number) => to >= 1 && to <= level && onShow(to === level ? undefined : to);
  return (
    <div className="qm-level-steps">
      <button type="button" aria-label={m.earlierLevel} title={m.earlierLevel} aria-disabled={shown <= 1} onClick={() => step(shown - 1)}>
        <span aria-hidden="true">‹</span>
      </button>
      <span role="status">{shown === level ? m.levelNow(level) : m.levelEarlier(shown)}</span>
      <button type="button" aria-label={m.laterLevel} title={m.laterLevel} aria-disabled={shown >= level} onClick={() => step(shown + 1)}>
        <span aria-hidden="true">›</span>
      </button>
    </div>
  );
}
