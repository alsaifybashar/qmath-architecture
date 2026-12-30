'use client';

import { useEffect, useRef } from 'react';
import { pathMessages, type PathMessages } from '../../components/path/messages';
import { isAvailable, isOff } from '../../components/shell/client-config';
import { useConfigSettled, useModuleStatuses } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { IslandCard } from '../island/focus/island-card';
import { useAnswer } from '../island/progress/use-answer';
import { catalogPath, courseHref, isCatalog } from '../lessons/bundles';
import { lessonsOf } from '../lessons/progress';
import { useBundle } from '../lessons/use-bundle';
import type { Habits } from '../planner/api';
import { tidy } from '../practice/review-set';
import { LearnPath } from './learn-path';
import { useLearning, type Path } from './learning';
import { dashboardMessages, type DashboardMessages } from './messages';
import { StepView } from './next-step';
import { useHeld } from './use-held';

/** The path of lessons, the streak and the island, and nothing else (ADR-0063). The path needs only the static content. */
export function DashboardView({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const m = dashboardMessages(locale);
  const statuses = useModuleStatuses();
  const planner = isAvailable(statuses, 'planner');
  // Not from adaptive, which keeps the last value after the streak has ended.
  const { answer: habits } = useAnswer<Habits>('/planner/v1/habits', useConfigSettled() && planner);
  const catalog = useBundle(catalogPath(locale), isCatalog);
  const pathArea = useRef<HTMLDivElement>(null);
  const learning = useHeld(useLearning(catalog, locale), pathArea);
  useEffect(() => tidy(owner), [owner]);

  const path = learning?.path;
  if (habits === 'signedOut' || path === 'signedOut') return <SignInPrompt locale={locale} page />;
  const finished = typeof path === 'object' && lessonsOf(path.outline).every((l) => path.done?.has(l.lessonId)) ? path.outline : undefined;
  const noCourses = catalog.state === 'ok' && catalog.data.courses.length === 0;
  return (
    <div className="qm-dash">
      {noCourses || isOff(statuses, 'planner') ? null : <Streak days={planner && habits !== 'failed' ? habits?.currentStreak : 'failed'} m={m} />}
      <div className="qm-dash-path" ref={pathArea}>
        {/* Always there, so that each change is read out. The path shows its own state on the page. */}
        <p role="status" className="qm-dash-sr">
          {pathStatus(path, pathMessages(locale))}
        </p>
        {finished && learning ? (
          <section className="qm-card" aria-labelledby="qm-path">
            <h2 id="qm-path">{finished.title}</h2>
            <StepView step={learning.step} locale={locale} m={m} />
            <a className="qm-dash-all" href={courseHref(locale, finished.courseId)}>
              {pathMessages(locale).allLessons}
            </a>
          </section>
        ) : (
          <LearnPath path={path} catalog={catalog} locale={locale} />
        )}
      </div>
      <IslandCard locale={locale} owner={owner} />
    </div>
  );
}

const pathStatus = (path: Exclude<Path, 'signedOut'> | undefined, m: PathMessages) =>
  path === undefined ? m.loading : path === 'failed' ? m.failed : typeof path === 'object' && !path.done ? m.progressDown : null;

/** Keeps its place while the number is on its way, and when it does not come. */
function Streak({ days, m }: { days: number | 'failed' | undefined; m: DashboardMessages }) {
  return (
    <p role="status" className="qm-card qm-dash-streak" data-none={typeof days !== 'number' || days === 0}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2c1 3.5 5.5 6 5.5 11a5.5 5.5 0 01-11 0c0-2 1-3.4 2-4.4 0 2 1 3 2 3 0-3-1-6 1.5-9.6z" />
      </svg>
      <span>
        {days === undefined ? null : days === 'failed' ? (
          m.streakFailed
        ) : days === 0 ? (
          m.startStreak
        ) : (
          <>
            <strong>{days}</strong> {m.dayStreak(days)}
          </>
        )}
      </span>
    </p>
  );
}
