'use client';

import { useEffect, useRef, useState } from 'react';
import { Pip } from '../../components/mascot/pip';
import { PageTop } from '../../components/shell/page-top';
import type { Locale } from '../../i18n/config';
import { topicsById } from '../dashboard/api';
import { dashboardMessages } from '../dashboard/messages';
import type { ApiResult } from '../exams/api';
import { exerciseMessages } from '../exercises/messages';
import { catalogPath, isCatalog, practiceHref } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { practiceMessages } from './messages';
import { SetProblem } from './practice-view';
import { REVIEW, openReview, tidy, type ReviewSet } from './review-set';
import { SetExercises } from './set-exercises';

/** The heading of the page, outside the gate of the module, with the way back. */
export function ReviewTop({ locale }: { locale: Locale }) {
  const m = practiceMessages(locale);
  // The review is started and counted on the dashboard.
  return <PageTop heading={m.reviewTitle} back={{ href: `/${locale}/dashboard`, label: m.backToDashboard }} />;
}

/** The topics due for review today, as one short mixed set (ADR-0055). */
export function ReviewView({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const m = practiceMessages(locale);
  const e = exerciseMessages(locale);
  const [set, setSet] = useState<ApiResult<ReviewSet>>();
  // A new object loads again; `fresh` skips the saved set.
  const [load, setLoad] = useState({ fresh: false });
  const heading = useRef<HTMLHeadingElement>(null);
  const catalog = useBundle(catalogPath(locale), isCatalog);
  const topics = catalog.state === 'ok' ? topicsById(catalog.data) : undefined;

  // Before the set is read, and not again for a new one.
  useEffect(() => tidy(owner), [owner]);

  useEffect(() => {
    let live = true;
    setSet(undefined);
    void openReview(owner, load.fresh).then((opened) => {
      if (live) setSet(opened);
    });
    return () => {
      live = false;
    };
  }, [owner, load]);

  function reload(fresh: boolean) {
    setLoad({ fresh });
    // The button that was pressed goes away with the old set.
    heading.current?.focus();
  }

  const onward = (
    <a className="qm-button" href={`/${locale}/dashboard`}>
      {m.toDashboard}
    </a>
  );
  return (
    <div className="qm-set">
      <h2 ref={heading} tabIndex={-1}>
        {e.heading}
      </h2>
      {set === undefined ? (
        <p role="status">{e.loading}</p>
      ) : !set.ok ? (
        <SetProblem locale={locale} problem={set.problem} onRetry={() => reload(load.fresh)} />
      ) : set.body.exercises.length === 0 ? (
        <div role="status" className="qm-exam-state">
          <Pip pose="sleeping" size={96} />
          <p>{m.nothingDue}</p>
          {onward}
        </div>
      ) : (
        <SetExercises
          locale={locale}
          set={set.body}
          savedAs={[owner, REVIEW, undefined]}
          due={set.body.saved.due.map((t, i) => ({
            courseId: t.courseId,
            title: topics?.get(t.topicId)?.title,
            name: topics?.get(t.topicId)?.title ?? dashboardMessages(locale).topic(i + 1),
            href: practiceHref(locale, t.courseId, t.topicId),
            exerciseIds: t.exerciseIds,
          }))}
        >
          {(finished) => (
            <div className="qm-set-foot">
              <p className="qm-actions" hidden={!finished}>
                {onward}
                <button type="button" onClick={() => reload(true)}>
                  {m.moreReview}
                </button>
              </p>
              {finished ? null : <p>{m.reviewIntro}</p>}
            </div>
          )}
        </SetExercises>
      )}
    </div>
  );
}
