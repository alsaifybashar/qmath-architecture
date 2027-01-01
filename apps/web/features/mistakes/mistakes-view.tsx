'use client';

import { useEffect, useRef, useState } from 'react';
import { Pip } from '../../components/mascot/pip';
import { shellMessages } from '../../components/shell/messages';
import { useSaleMessages } from '../../components/shell/module-status';
import '../../components/shell/pip-card.css';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { topicsById } from '../dashboard/api';
import { dashboardMessages } from '../dashboard/messages';
import { drawnOf } from '../exercises/api';
import { exerciseMessages } from '../exercises/messages';
import { ExerciseItem } from '../exercises/views';
import { BookLinks, sectionsOf, useTitles } from '../lessons/book-links';
import { catalogPath, coursesHref, isCatalog } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { clearOthers } from '../practice/practice-set';
import { SetProblem } from '../practice/practice-view';
import { byTopic, readMistakes, type Read } from './api';
import { mistakesMessages } from './messages';
import './mistakes.css';

/** The exercises whose newest graded answer was wrong, each to answer again in place. */
export function MistakesView({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const m = mistakesMessages(locale);
  const e = useSaleMessages(exerciseMessages(locale));
  const [read, setRead] = useState<Read>();
  const [busy, setBusy] = useState(true);
  // A new object reads on; `from` is where.
  const [request, setRequest] = useState<{ from?: Read['next']; pressed: boolean }>({ pressed: false });
  // What the student's last "Show older mistakes" or "Try again" brought: its first exercise, or nothing.
  const [brought, setBrought] = useState<{ exerciseId: string | undefined }>();
  const status = useRef<HTMLDivElement>(null);
  const catalog = useBundle(catalogPath(locale), isCatalog);
  const topics = catalog.state === 'ok' ? topicsById(catalog.data) : undefined;
  const groups = byTopic(read?.entries ?? []);
  const inBooks = (ids: readonly string[]) => sectionsOf(ids.flatMap((id) => topics?.get(id) ?? []));
  const titles = useTitles(inBooks([...groups.map(([topicId]) => topicId), ...(read?.topicIds ?? [])]));

  // Before the exercises, which read their drafts.
  useEffect(() => clearOthers(owner), [owner]);

  useEffect(() => {
    let live = true;
    setBusy(true);
    void readMistakes(request.from).then((got) => {
      if (!live) return;
      setRead((r) => ({ ...got, entries: [...(r?.entries ?? []), ...got.entries] }));
      setBusy(false);
      if (request.pressed) setBrought({ exerciseId: got.entries[0]?.exercise.exerciseId });
    });
    return () => {
      live = false;
    };
  }, [request]);

  useEffect(() => {
    if (!brought) return;
    const heading = brought.exerciseId === undefined ? null : document.getElementById(`exercise-${brought.exerciseId}`);
    if (heading) heading.tabIndex = -1;
    (heading ?? status.current)?.focus();
  }, [brought]);

  if (read === undefined) return <p role="status">{e.loading}</p>;
  const { entries, next, problem, topicIds = [] } = read;
  const more = () => void (busy || setRequest({ from: next, pressed: true }));
  const nothing = entries.length === 0 || (brought !== undefined && brought.exerciseId === undefined);
  const none = entries.length === 0 && next === null && !problem;
  return (
    <div className="qm-mistakes">
      {entries.length > 0 ? <p>{m.intro}</p> : null}
      {groups.map(([topicId, group], i) => (
        <section key={topicId} aria-labelledby={`qm-mistakes-${i}`}>
          <h2 id={`qm-mistakes-${i}`}>{topics?.get(topicId)?.title ?? dashboardMessages(locale).topic(i + 1)}</h2>
          <ol className="qm-exercises">
            {group.map(({ mistake, exercise }, j) => (
              // The old result stays away: it would tell the answer of a question with few choices.
              <ExerciseItem key={exercise.exerciseId} student={owner === undefined ? undefined : { id: owner, since: 0 }} exercise={exercise} n={j + 1} locale={locale} m={e} latest={undefined} first={drawnOf(mistake)} />
            ))}
          </ol>
          <BookLinks locale={locale} sections={inBooks([topicId])} titles={titles} />
        </section>
      ))}
      <div ref={status} tabIndex={-1} className={none ? 'qm-card qm-pip-card' : undefined}>
        {none ? <Pip pose="cheer" size={96} /> : null}
        {problem?.status === 401 && entries.length === 0 ? (
          <SignInPrompt locale={locale} page />
        ) : problem ? (
          <SetProblem locale={locale} problem={problem} onRetry={more} />
        ) : (
          <>
            <p role="status">{next !== null ? (nothing ? m.notHere : null) : entries.length === 0 ? m.none : brought ? m.end : null}</p>
            {none ? (
              <a className="qm-button" href={coursesHref(locale)}>
                {shellMessages(locale).toCourses}
              </a>
            ) : next === null ? null : (
              <button type="button" aria-disabled={busy} onClick={more}>
                {m.more}
              </button>
            )}
          </>
        )}
      </div>
      {/* Content is down, and the links need no API. */}
      {entries.length === 0 ? <BookLinks locale={locale} sections={inBooks(topicIds)} titles={titles} /> : null}
    </div>
  );
}
