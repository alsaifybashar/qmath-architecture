'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Locale } from '../../../i18n/config';
import { HEIGHT, WIDTH, drawIsland } from '../focus/picture';
import { useKeepFocus } from '../keep-focus';
import { additions, layoutOf, timeOfDay, type Addition, type Island, type Layout } from '../layout';
import { islandMessages } from '../messages';
import type { IslandScene } from '../scene';
import './hero.css';
import { heroMessages } from './messages';

interface Props {
  island: Pick<Island, 'biome' | 'weekStart' | 'topics' | 'level'>;
  /** An earlier level that the student looks at. Undefined is the present one, also after it goes up. */
  shownLevel?: number | undefined;
  /** False: no turning and no zooming, so the page scrolls over the scene. */
  interactive: boolean;
  /** The names of the landmarks, which the island itself does not have. */
  topics?: readonly { topicId: string; title: string }[];
  /** The landmark that the camera goes to. */
  chosen?: string | undefined;
  onChoose?: (topicId: string | undefined) => void;
  /** There is no WebGL, its context is lost, or the scene did not load. The still picture stays. */
  onBroken?: () => void;
  /** False: the scene is not loaded yet, because something on the page goes first. The still picture stands there. */
  ready?: boolean;
  locale: Locale;
  /** The names of the part and of the 3D view, where the island is not that of this week. */
  words?: { section: string; scene: string };
  /** The panels of the page. They lie over the island. */
  children?: ReactNode;
}

const PAUSED_KEY = 'qm-island-paused';
const NOTE_MS = 4_000;

// Reading and writing localStorage throws when the browser blocks it. The choice then lives for this page only.
function wasPaused(): boolean {
  try {
    return localStorage.getItem(PAUSED_KEY) === '1';
  } catch {
    return false;
  }
}
function rememberPaused(paused: boolean) {
  try {
    if (paused) localStorage.setItem(PAUSED_KEY, '1');
    else localStorage.removeItem(PAUSED_KEY);
  } catch {
    // See above.
  }
}

/** After the page has loaded and has nothing to do. Safari has no `requestIdleCallback`. */
function whenIdle(act: () => void) {
  const idle = () => void ('requestIdleCallback' in window ? requestIdleCallback(act) : setTimeout(act, 300));
  if (document.readyState === 'complete') idle();
  else window.addEventListener('load', idle, { once: true });
}

/** A still picture of an island. `label` only where it is the island, not what stands there until the scene comes. */
export function Picture({ layout, label }: { layout: Layout; label?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => canvas.current?.getContext('2d')?.putImageData(new ImageData(drawIsland(layout), WIDTH), 0, 0), [layout]);
  return <canvas ref={canvas} className="qm-hero-picture" width={WIDTH} height={HEIGHT} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })} />;
}

const CLOUD = 'M6 0h4v1h3v1h3v1h1v1h1v1H1V4H0V3h2V2h2V1h2z';

/**
 * The living island of this week, with glass panels over it (ADR-0068). The page sets its height with `--qm-hero-height`, and
 * with `--qm-hero-inset` the room for the island when something covers an edge. three.js loads here, after the page.
 */
export function IslandHero({ island, shownLevel, interactive, topics: names, chosen, onChoose, onBroken, ready = true, locale, words, children }: Props) {
  const m = islandMessages(locale);
  const h = heroMessages(locale);
  const { biome, weekStart, topics } = island;
  const level = Math.min(shownLevel ?? island.level, island.level);
  const layout = useMemo(() => layoutOf({ biome, weekStart, topics }, level), [biome, weekStart, topics, level]);
  const name = names?.find((t) => t.topicId === chosen);
  const view = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const keepFocus = useKeepFocus('qm-content');
  const [scene, setScene] = useState<IslandScene>();
  const [broken, setBroken] = useState(false);
  const [paused, setPaused] = useState(wasPaused);
  const [news, setNews] = useState<{ level: number; adds: Addition[] }>();
  const on = useRef({ onChoose, onBroken });
  on.current = { onChoose, onBroken };

  useEffect(() => {
    if (!ready) return;
    let live = true;
    let created: IslandScene | undefined;
    const end = () => {
      live = false;
      created?.dispose();
      created = undefined;
      setScene(undefined);
    };
    const fail = () => {
      if (!live) return;
      end();
      setBroken(true);
      on.current.onBroken?.();
    };
    whenIdle(() => {
      if (!live) return;
      import('../scene')
        .then(({ createScene }) => {
          if (!live || !view.current || !labels.current) return;
          created = createScene({ view: view.current, labels: labels.current, interactive, sway: true, onPick: (topicId) => on.current.onChoose?.(topicId), onLost: fail });
          setScene(created);
        })
        .catch(fail);
    });
    return end;
  }, [interactive, ready]);

  // Before the browser paints, so that there is always an island: the picture or the scene.
  useLayoutEffect(() => scene?.pause(paused), [scene, paused]);
  const shownWeek = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (!scene) return;
    scene.show(layout, shownWeek.current === weekStart && level === island.level);
    shownWeek.current = weekStart;
  }, [scene, layout]);
  useLayoutEffect(() => scene?.choose(chosen), [scene, chosen]);

  const before = useRef({ weekStart, level: island.level });
  useEffect(() => {
    const { weekStart: week, level: from } = before.current;
    before.current = { weekStart, level: island.level };
    setNews(week === weekStart && from < island.level && level === island.level ? { level, adds: additions(island, from, level) } : undefined);
  }, [weekStart, island.level, level]);
  useEffect(() => {
    if (!news) return;
    const timer = setTimeout(() => setNews(undefined), NOTE_MS);
    return () => clearTimeout(timer);
  }, [news]);

  const tools = [
    [m.turnLeft, '↺', () => scene?.turn(-0.4)],
    [m.turnRight, '↻', () => scene?.turn(0.4)],
    [m.zoomIn, '+', () => scene?.zoom(1.2)],
    [m.zoomOut, '−', () => scene?.zoom(1 / 1.2)],
  ] as const;
  return (
    <section className="qm-hero" aria-label={words?.section ?? m.weekIsland} data-paused={paused}>
      <div className="qm-hero-sky" aria-hidden="true">
        {[0, 1, 2].map((n) => (
          <div key={n} className="qm-hero-cloud">
            <svg viewBox="0 0 18 5">
              <path d={CLOUD} />
            </svg>
          </div>
        ))}
      </div>
      {broken ? (
        <div className="qm-hero-island" data-time={timeOfDay(new Date().getHours())}>
          <Picture layout={layout} label={m.picture(level)} />
        </div>
      ) : (
        <div ref={keepFocus} className="qm-hero-island">
          {/* The scene keeps the time of day up to date from here on. */}
          <div
            ref={view}
            className="qm-hero-view"
            data-time={timeOfDay(new Date().getHours())}
            {...(interactive ? { role: 'group', tabIndex: 0, 'aria-label': words?.scene ?? m.scene } : { role: 'img', 'aria-label': m.picture(level) })}
          />
          {scene ? null : <Picture layout={layout} />}
          <div ref={labels} className="qm-hero-labels">
            {scene && name ? (
              <span className="qm-frost" data-topic={name.topicId}>
                {name.title}
              </span>
            ) : null}
          </div>
        </div>
      )}
      {/* Before the panels, so that the keyboard reaches turn, zoom and pause first. */}
      <div className="qm-frost qm-hero-tools">
        {interactive && !broken ? (
          <div ref={keepFocus}>
            {tools.map(([label, sign, act]) => (
              <button key={label} type="button" aria-label={label} title={label} onClick={act}>
                <span aria-hidden="true">{sign}</span>
              </button>
            ))}
          </div>
        ) : null}
        <button
          type="button"
          className="qm-hero-pause"
          aria-label={h.pause}
          title={h.pause}
          aria-pressed={paused}
          onClick={() => {
            rememberPaused(!paused);
            setPaused(!paused);
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d={paused ? 'M4 2l10 6-10 6z' : 'M3 2h3.5v12H3zM9.5 2H13v12H9.5z'} />
          </svg>
        </button>
      </div>
      {children}
      <div role="status" className="qm-hero-news">
        {news ? (
          <p className="qm-frost">
            <strong>{h.levelUp(news.level)}</strong>
            <span>{h.whatIsNew(h.adds(news.adds))}</span>
          </p>
        ) : null}
      </div>
    </section>
  );
}
