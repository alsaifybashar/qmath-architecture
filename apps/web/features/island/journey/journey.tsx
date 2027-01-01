'use client';

import type { GamificationComponents } from '@qmath/contracts/api';
import { useEffect, useMemo } from 'react';
import type { Locale } from '../../../i18n/config';
import { archiveMessages } from '../archive/messages';
import { mapHref, reviewHref, type IslandPage, type IslandSummary } from '../archive/weeks';
import { loadIsland } from '../focus/store';
import { Picture } from '../hero/hero';
import { insightMessages } from '../insights/messages';
import { BIOMES, layoutOf, weekNumber, type Island } from '../layout';
import { islandMessages } from '../messages';
import { progressMessages } from '../progress/messages';
import { useAnswer } from '../progress/use-answer';
import './journey.css';
import { journeyMessages } from './messages';

type Points = GamificationComponents['schemas']['PointsSummary'];
type Achievements = GamificationComponents['schemas']['AchievementList'];

/** A finished island. `/islands` does not say which topics it had, so it stands without landmarks. */
function Past({ island, locale }: { island: IslandSummary; locale: Locale }) {
  const m = islandMessages(locale);
  const a = archiveMessages(locale);
  const layout = useMemo(() => layoutOf({ ...island, topics: [] }, island.level), [island]);
  return (
    <a href={reviewHref(locale, island.weekStart)}>
      <Picture layout={layout} />
      <strong>{a.shortWeek(weekNumber(island.weekStart))}</strong>
      <span>
        {m.level(island.level)}
        {island.xp > 0 ? ` · ${a.xp(island.xp)}` : null}
      </span>
    </a>
  );
}

/** What the student has earned over all weeks. Each part is left out alone when it cannot be read. */
export function Journey({ locale, island }: { locale: Locale; island: Island }) {
  const m = journeyMessages(locale);
  const p = progressMessages(locale);
  const a = archiveMessages(locale);
  // New XP changes all three.
  const version = `${island.today.date} ${island.today.xp}`;
  const { answer: points } = useAnswer<Points>('/gamification/v1/points', true, version);
  const { answer: achievements } = useAnswer<Achievements>('/gamification/v1/achievements', true, version);
  const { answer: islands } = useAnswer<IslandPage>('/gamification/v1/islands?limit=6', true, version);
  const answers = [points, achievements, islands];
  // The island then says who is signed in.
  const signedOut = answers.includes('signedOut');
  useEffect(() => {
    if (signedOut) void loadIsland();
  }, [signedOut]);

  // An answer of another shape leaves out its own part, as a failed one does.
  const total = typeof points === 'object' && typeof points?.total === 'number' ? points.total : undefined;
  const past = typeof islands === 'object' && Array.isArray(islands?.items) ? islands.items.filter((i) => Object.hasOwn(BIOMES, i?.biome)) : undefined;
  const earned = typeof achievements === 'object' && Array.isArray(achievements?.items) ? achievements.items : undefined;
  const goals = (earned ?? []).filter((g) => g?.progress && g.title);
  const loading = answers.includes(undefined);
  // A new student sees no zeros while the slowest read is on its way.
  const waiting = loading && !island.xp;
  const none = !loading && total === undefined && past === undefined && earned === undefined;
  // Nothing earned yet: a line in place of bars and numbers at zero.
  const fresh = !loading && !island.xp && (total !== undefined || past !== undefined) && !total && !past?.length && !goals.some((g) => g.unlockedAt || g.progress.current > 0);
  return (
    <section className="qm-journey" aria-labelledby="qm-journey">
      <h2 id="qm-journey">{m.heading}</h2>
      {/* Always there, so that it is read out. */}
      <p role="status" className={loading ? 'qm-journey-sum' : 'qm-progress-sr'}>
        {loading ? m.loading : null}
      </p>
      {fresh ? <p>{m.start}</p> : null}
      {none ? <p>{insightMessages(locale).failed}</p> : null}
      {total ? <p className="qm-journey-sum">{m.totalXp(total.toLocaleString(locale))}</p> : null}
      {past?.length ? (
        <ul className="qm-journey-past" aria-label={m.islands}>
          {past.map((p) => (
            <li key={p.weekStart}>
              <Past island={p} locale={locale} />
            </li>
          ))}
        </ul>
      ) : past && !fresh && !waiting ? (
        <p className="qm-journey-sum">{a.mapEmpty}</p>
      ) : null}
      {!fresh && !waiting && goals.length > 0 ? (
        <>
          <h3>{p.achievementsHeading}</h3>
          <ul className="qm-journey-goals">
            {goals.map(({ achievementId, title, unlockedAt, progress: { current, target } }) => (
              <li key={achievementId} data-done={Boolean(unlockedAt)}>
                <strong>{title[locale]}</strong>
                <progress aria-hidden="true" value={unlockedAt ? target : current} max={target} />
                <span>{unlockedAt ? `✓ ${p.unlocked}` : p.countOf(current, target)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="qm-actions">
        <a className="qm-button qm-button-secondary" href={mapHref(locale)}>
          {a.mapHeading}
        </a>
        <a className="qm-button qm-button-secondary" href={`/${locale}/island/progress`}>
          {insightMessages(locale).history}
        </a>
      </p>
    </section>
  );
}
