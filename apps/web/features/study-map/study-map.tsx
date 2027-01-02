'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { useShown } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { Contained } from '../exercises/contained';
import { studyMapMessages, type StudyMapMessages } from './messages';
import { usePresence } from './presence';
import type { CampusScene } from './scene';
import './study-map.css';
import type { CampusMap } from './walks';

const CAMPUS = '/content/campus/liu.json';

/** How many others study the course now, over the campus of Linköping University (ADR-0070, ADR-0072). */
export function StudyMap({ locale, courseId }: { locale: Locale; courseId: string }) {
  return useShown('gamification') ? (
    <Contained fallback={null}>
      <Card locale={locale} courseId={courseId} />
    </Contained>
  ) : null;
}

const OPEN_MS = 3000;
const CLOSE_MS = 2000;

/** The map grows when the mouse rests on it for 3 seconds, on a click and with its button. It shrinks 2 seconds after the mouse left, on a click outside, with the button, with Escape and when the keyboard goes on. */
function useLarge(card: RefObject<HTMLElement | null>) {
  const [large, setLarge] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const set = useCallback((to: boolean) => {
    clearTimeout(timer.current);
    setLarge(to);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!large) return;
    // A click, not a press: the page must not move under a link before the click has reached it.
    const click = (event: MouseEvent) => {
      if (!event.composedPath().includes(card.current as EventTarget)) set(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') set(false);
    };
    // Not on blur, which comes with a press of the mouse. Focus must not go on behind the large map.
    const tabbed = (event: KeyboardEvent) => {
      if (event.key === 'Tab' && !card.current?.contains(document.activeElement)) set(false);
    };
    document.addEventListener('click', click);
    document.addEventListener('keydown', key);
    document.addEventListener('keyup', tabbed);
    return () => {
      document.removeEventListener('click', click);
      document.removeEventListener('keydown', key);
      document.removeEventListener('keyup', tabbed);
    };
  }, [card, large, set]);
  const after = (ms: number, to: boolean) => (event: ReactPointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setLarge(to), ms);
  };
  return { large, set, hover: { onPointerEnter: after(OPEN_MS, true), onPointerLeave: after(CLOSE_MS, false) } };
}

function Card({ locale, courseId }: { locale: Locale; courseId: string }) {
  const m = studyMapMessages(locale);
  const id = useId();
  const card = useRef<HTMLElement>(null);
  const { presence, failed } = usePresence(courseId);
  const known = failed ? undefined : presence;
  const atLiu = known?.campuses.find((c) => c.campus === 'liu')?.students ?? 0;
  const [broken, setBroken] = useState(false);
  const onBroken = useCallback(() => setBroken(true), []);
  const { large, set, hover } = useLarge(card);
  const opens = broken
    ? {}
    : {
        ...hover,
        onClick: (event: ReactMouseEvent) => {
          if (!(event.target as Element).closest('a, button')) set(true);
        },
      };
  return (
    // The click is a shortcut for the mouse; the button does the same for the keyboard.
    <section ref={card} className="qm-study" aria-labelledby={id} data-large={large && !broken} data-broken={broken} {...opens}>
      {broken ? null : <Scene students={atLiu} you={known?.campus === 'liu' ? m.you : undefined} onBroken={onBroken} m={m} />}
      <div className="qm-study-text">
        <h2 id={id}>{m.heading}</h2>
        <p role="status">
          {known ? (
            <>
              <strong>{known.others ? `${known.others}+` : m.fewer}</strong> {m.others}
            </>
          ) : failed ? (
            m.failed
          ) : (
            m.loading
          )}
        </p>
        {(large || broken) && known && known.campuses.length > 0 ? (
          <ul role="list">
            {known.campuses.map((c) => (
              <li key={c.campus}>
                <span>{m.campus[c.campus]}</span> <strong>{c.students}+</strong>
              </li>
            ))}
          </ul>
        ) : null}
        {large && !broken ? <p className="qm-study-hint">{atLiu > 0 ? m.dots : m.noDots}</p> : null}
      </div>
      {broken ? null : (
        <button type="button" className="qm-button-quiet qm-study-size" aria-expanded={large} aria-label={m.expand} onClick={() => set(!large)}>
          <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={large ? 'M17 3l-5 5m0-4v4h4M3 17l5-5m0 4v-4H4' : 'M12 8l5-5m-4 0h4v4M8 12l-5 5m4 0H3v-4'} />
          </svg>
        </button>
      )}
    </section>
  );
}

const isDark = () => {
  const theme = document.documentElement.dataset['theme'];
  return theme === 'dark' || (theme !== 'light' && !matchMedia('(prefers-color-scheme: light)').matches);
};

/** Decoration: the numbers stand over it as text. `onBroken`: no WebGL, or the file did not come. */
function Scene({ students, you, onBroken, m }: { students: number; you: string | undefined; onBroken: () => void; m: StudyMapMessages }) {
  const view = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<CampusScene>();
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
      onBroken();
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
  }, [onBroken]);

  useLayoutEffect(() => scene?.show(students, you), [scene, students, you]);
  useLayoutEffect(() => scene?.pause(paused), [scene, paused]);

  return (
    <>
      <div ref={view} className="qm-study-view" aria-hidden="true" inert />
      {scene ? (
        <button type="button" className="qm-button-quiet qm-study-pause" aria-pressed={paused} aria-label={m.pause} onClick={() => setPaused(!paused)}>
          <span aria-hidden="true">{paused ? '▶' : '❚❚'}</span>
        </button>
      ) : null}
      <small>
        © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>
      </small>
    </>
  );
}
