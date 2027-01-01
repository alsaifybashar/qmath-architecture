'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useShown } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { Contained } from '../exercises/contained';
import { studyMapMessages, type StudyMapMessages } from './messages';
import { usePresence } from './presence';
import type { CampusScene } from './scene';
import './study-map.css';
import type { CampusMap } from './walks';

const CAMPUS = '/content/campus/liu.json';

/** How many others study the course now, over the campus of Linköping University (ADR-0070). */
export function StudyMap({ locale, courseId }: { locale: Locale; courseId: string }) {
  return useShown('gamification') ? (
    <Contained fallback={null}>
      <Card locale={locale} courseId={courseId} />
    </Contained>
  ) : null;
}

function Card({ locale, courseId }: { locale: Locale; courseId: string }) {
  const m = studyMapMessages(locale);
  const id = useId();
  const { presence, failed, share } = usePresence(courseId);
  const known = failed ? undefined : presence;
  const atLiu = known?.campuses.find((c) => c.campus === 'liu')?.students ?? 0;
  return (
    <section className="qm-card qm-study" aria-labelledby={id}>
      <h2 id={id}>{m.heading}</h2>
      <div className="qm-study-now">
        <Scene students={atLiu} you={known?.campus === 'liu' ? m.you : undefined} m={m} />
        <div>
          {known ? (
            <>
              <p className="qm-study-count">
                <strong>{known.others ? `${known.others}+` : m.fewer}</strong> {m.others}
              </p>
              {known.campuses.length > 0 ? (
                <ul role="list">
                  {known.campuses.map((c) => (
                    <li key={c.campus}>
                      <span>{m.campus[c.campus]}</span> <strong>{c.students}+</strong>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : (
            <p role="status">{failed ? m.failed : m.loading}</p>
          )}
          <p className="qm-study-hint">{atLiu > 0 ? m.dots : m.noDots}</p>
        </div>
      </div>
      {presence ? <Share sharing={presence.sharing} elsewhere={known !== undefined && known.campus === undefined} share={share} m={m} /> : null}
    </section>
  );
}

function Share({ sharing, elsewhere, share, m }: { sharing: boolean; elsewhere: boolean; share: (on: boolean) => Promise<boolean>; m: StudyMapMessages }) {
  const id = useId();
  const [wanted, setWanted] = useState<boolean>();
  const [failed, setFailed] = useState(false);
  const change = async (on: boolean) => {
    if (wanted !== undefined) return;
    setWanted(on);
    setFailed(!(await share(on)));
    setWanted(undefined);
  };
  return (
    <div className="qm-study-share">
      <input id={id} type="checkbox" checked={wanted ?? sharing} aria-describedby={`${id}-hint`} onChange={(event) => void change(event.target.checked)} />
      <label htmlFor={id}>{m.share}</label>
      <p id={`${id}-hint`} className="qm-study-hint">
        {m.shareHint}
      </p>
      <p role="status" className="qm-study-hint">
        {failed ? m.shareFailed : sharing && elsewhere ? m.elsewhere : null}
      </p>
    </div>
  );
}

const isDark = () => {
  const theme = document.documentElement.dataset['theme'];
  return theme === 'dark' || (theme !== 'light' && !matchMedia('(prefers-color-scheme: light)').matches);
};

/** Decoration: the numbers stand beside it as text. Without WebGL or the file its room stays empty of it. */
function Scene({ students, you, m }: { students: number; you: string | undefined; m: StudyMapMessages }) {
  const view = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<CampusScene>();
  const [broken, setBroken] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const place = view.current;
    if (!place) return;
    let live = true;
    let created: CampusScene | undefined;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    setPaused(still);
    const end = () => {
      live = false;
      near.disconnect();
      created?.dispose();
      created = undefined;
      setScene(undefined);
    };
    const fail = () => {
      if (!live) return;
      end();
      setBroken(true);
    };
    // The library and the campus are large: they load when the card comes near.
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        near.disconnect();
        Promise.all([import('./scene'), fetch(CAMPUS).then((r) => (r.ok ? (r.json() as Promise<CampusMap>) : Promise.reject(new Error('No campus'))))])
          .then(([{ createCampusScene }, map]) => {
            if (!live) return;
            created = createCampusScene({ view: place, map, dark: isDark(), paused: still, onLost: fail });
            setScene(created);
          })
          .catch(fail);
      },
      { rootMargin: '200px' },
    );
    near.observe(place);
    return end;
  }, []);

  useLayoutEffect(() => scene?.show(students, you), [scene, students, you]);
  useLayoutEffect(() => scene?.pause(paused), [scene, paused]);

  if (broken) return null;
  return (
    <div className="qm-study-scene">
      <div ref={view} className="qm-study-view" aria-hidden="true" />
      {scene ? (
        <button type="button" className="qm-button-quiet" aria-pressed={paused} aria-label={m.pause} onClick={() => setPaused(!paused)}>
          <span aria-hidden="true">{paused ? '▶' : '❚❚'}</span>
        </button>
      ) : null}
      <small>
        © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>
      </small>
    </div>
  );
}
