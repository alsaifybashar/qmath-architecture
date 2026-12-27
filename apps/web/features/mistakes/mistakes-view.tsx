'use client';

import { useEffect, useRef, useState } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { topicsById } from '../dashboard/api';
import { dashboardMessages } from '../dashboard/messages';
import { drawnOf } from '../exercises/api';
import { exerciseMessages } from '../exercises/messages';
import { ExerciseItem } from '../exercises/views';
import { catalogPath, isCatalog } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { clearOthers } from '../practice/practice-set';
import { SetProblem } from '../practice/practice-view';
import { byTopic, readMistakes, type Read } from './api';
import { mistakesMessages } from './messages';

/** The exercises whose newest graded answer was wrong, each to answer again in place. */
export function MistakesView({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const m = mistakesMessages(locale);
  const e = useSaleMessages(exerciseMessages(locale));
  const [read, setRead] = useState<Read>();
  const [busy, setBusy] = useState(true);
  // What the student's last "Show older mistakes" or "Try again" brought: its first exercise, or nothing.
  const [brought, setBrought] = useState<{ exerciseId: string | undefined }>();
  const status = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  const catalog = useBundle(catalogPath(locale), isCatalog);
  const topics = catalog.state === 'ok' ? topicsById(catalog.data) : undefined;

  async function load(pressed: boolean) {
    setBusy(true);
    const got = await readMistakes(read?.next);
    if (!live.current) return;
    setRead((r) => ({ ...got, entries: [...(r?.entries ?? []), ...got.entries] }));
    setBusy(false);
    if (pressed) setBrought({ exerciseId: got.entries[0]?.exercise.exerciseId });
  }

  useEffect(() => {
    live.current = true;
    clearOthers(owner);
    void load(false);
    return () => void (live.current = false);
  }, []);

  useEffect(() => {
    if (!brought) return;
    const heading = brought.exerciseId === undefined ? null : document.getElementById(`exercise-${brought.exerciseId}`);
    if (heading) heading.tabIndex = -1;
    (heading ?? status.current)?.focus();
  }, [brought]);

  if (read === undefined) return <p role="status">{e.loading}</p>;
  const { entries, next, problem } = read;
  return (
    <div className="qm-panel">
      {entries.length > 0 ? <p>{m.intro}</p> : null}
      {byTopic(entries).map(([topicId, group], i) => (
        <section key={topicId} aria-labelledby={`qm-mistakes-${i}`}>
          <h2 id={`qm-mistakes-${i}`}>{topics?.get(topicId)?.title ?? dashboardMessages(locale).topic(i + 1)}</h2>
          <ol className="qm-exercises">
            {group.map(({ mistake, exercise }, j) => (
              // The old result stays away: it would tell the answer of a question with few choices.
              <ExerciseItem key={exercise.exerciseId} student={owner === undefined ? undefined : { id: owner, since: 0 }} exercise={exercise} n={j + 1} locale={locale} m={e} latest={undefined} first={drawnOf(mistake)} />
            ))}
          </ol>
        </section>
      ))}
      <div ref={status} tabIndex={-1}>
        {problem ? (
          <SetProblem locale={locale} problem={problem} onRetry={() => void (busy || load(true))} />
        ) : (
          <>
            <p role="status">{next !== null ? (entries.length === 0 ? m.notHere : null) : entries.length === 0 ? m.none : brought ? m.end : null}</p>
            {next === null ? null : (
              <button type="button" aria-disabled={busy} onClick={() => void (busy || load(true))}>
                {m.more}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
