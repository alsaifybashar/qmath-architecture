'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { Contained } from '../exercises/contained';
import { doubtStudent, useStudy } from '../island/focus/store';
import { Analytics } from '../island/insights/analytics';
import { catalogPath, isCatalog } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { tidy } from '../practice/review-set';
import { ActiveCourses } from './courses/active-courses';
import { IslandTop } from './island-top';
import { dashboardMessages } from './messages';

/** The island, the active courses and the insights (ADR-0068). The courses need neither of the other two. */
export function DashboardView({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const catalog = useBundle(catalogPath(locale), isCatalog);
  const { failure, returns = 0 } = useStudy();
  // For the student who was here then: after another return the courses are asked again.
  const [signedOutAt, setSignedOutAt] = useState<number>();
  const now = useRef(returns);
  now.current = returns;
  const onSignedOut = useCallback(() => {
    // The same student can sign in again in another tab, and the courses are then asked again.
    doubtStudent();
    setSignedOutAt(now.current);
  }, []);
  // The 3D scene loads after the courses (ADR-0068 point 7).
  const [coursesShown, setCoursesShown] = useState(false);
  const onSettled = useCallback(() => setCoursesShown(true), []);
  const courses = useRef<HTMLDivElement>(null);
  useEffect(() => tidy(owner), [owner]);

  if (failure === 'signedOut' || signedOutAt === returns) return <SignInPrompt locale={locale} page />;
  return (
    <div className="qm-dash">
      <IslandTop locale={locale} owner={owner} below={courses} coursesShown={coursesShown} />
      <div className="qm-dash-courses" ref={courses}>
        <Contained fallback={<a href={`/${locale}/courses`}>{dashboardMessages(locale).toCourses}</a>}>
          <ActiveCourses locale={locale} catalog={catalog} owner={owner} onSignedOut={onSignedOut} onSettled={onSettled} />
        </Contained>
      </div>
      {/* An answer that breaks the numbers does not take the courses with it. */}
      <Contained fallback={null}>
        <Analytics locale={locale} owner={owner} catalog={catalog} />
      </Contained>
    </div>
  );
}
