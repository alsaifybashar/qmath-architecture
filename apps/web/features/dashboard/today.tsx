'use client';

import { useEffect } from 'react';
import { useShown } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { Contained } from '../exercises/contained';
import { knowStudent, loadIsland, useStudy } from '../island/focus/store';
import { islandMessages } from '../island/messages';
import type { DashboardMessages } from './messages';

/** The streak from adaptive and the XP of the week from gamification; each only when its module answers and there is one. */
export function Stats({ streak, locale, m }: { streak: number | undefined; locale: Locale; m: DashboardMessages }) {
  const { island } = useStudy();
  const xp = useShown('gamification') ? island?.xp : undefined;
  return (
    <p className="qm-dash-stats">
      {streak ? (
        <span>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 2c1 3.5 5.5 6 5.5 11a5.5 5.5 0 01-11 0c0-2 1-3.4 2-4.4 0 2 1 3 2 3 0-3-1-6 1.5-9.6z" />
          </svg>
          {m.streakNow(streak)}
        </span>
      ) : null}{' '}
      {xp === undefined ? null : (
        <span>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M13.5 2L5 13.5h5.5L9.5 22 19 9.8h-5.7z" />
          </svg>
          {islandMessages(locale).weekXp(xp)}
        </span>
      )}
    </p>
  );
}

interface GoalProps {
  owner: string | undefined;
  locale: Locale;
  m: DashboardMessages;
}

/** Today's XP against the goal of this island. Not there until gamification answers. */
export function DailyGoalCard(props: GoalProps) {
  return useShown('gamification') ? (
    <Contained fallback={null}>
      <Goal {...props} />
    </Contained>
  ) : null;
}

function Goal({ owner, locale, m }: GoalProps) {
  const { island } = useStudy();
  useEffect(() => {
    knowStudent(owner);
    void loadIsland();
  }, [owner]);
  if (!island) return null;
  const im = islandMessages(locale);
  const { today, xpPerLevel } = island;
  return (
    <section className="qm-card qm-dash-goal" aria-labelledby="qm-daily-goal">
      <div>
        <h2 id="qm-daily-goal">{im.goalHeading}</h2>
        <a href={`/${locale}/island`}>{m.changeGoal}</a>
      </div>
      <p>{im.todayXp(today.xp, xpPerLevel)}</p>
      <progress value={Math.min(today.xp, xpPerLevel)} max={xpPerLevel} aria-label={im.goalHeading} />
    </section>
  );
}
