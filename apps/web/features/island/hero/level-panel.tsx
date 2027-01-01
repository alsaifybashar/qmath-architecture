import type { Locale } from '../../../i18n/config';
import { MAX_LEVEL, daysLeft, type Island } from '../layout';
import { islandMessages } from '../messages';
import './hero.css';

/** The level, how far it is to the next one and how long the week lasts, on glass over the island. The page gives it a place and a width. */
export function LevelPanel({ island, locale }: { island: Island; locale: Locale }) {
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
        <span>{m.daysLeft(daysLeft(weekStart, today.date))}</span>
      </p>
      <p>{top ? m.highestLevel(xp) : m.toNextLevel(since, xpPerLevel, level + 1)}</p>
      <progress value={top ? xpPerLevel : since} max={xpPerLevel} aria-label={m.levelProgress} />
    </div>
  );
}
