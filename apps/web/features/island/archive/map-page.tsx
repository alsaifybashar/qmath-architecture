'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Pip } from '../../../components/mascot/pip';
import { SignInPrompt, loadFailure } from '../../../components/shell/sign-in-prompt';
import type { Locale } from '../../../i18n/config';
import { call } from '../../exercises/api';
import { useKeepFocus } from '../keep-focus';
import { islandMessages } from '../messages';
import { MapStage } from './map-stage';
import { archiveMessages } from './messages';
import { reviewHref, weekName, type IslandPage, type IslandSummary } from './weeks';

const LOAD_MS = 10_000;
const PAGE = 12;

/** The finished islands from `GET /api/gamification/v1/islands`, a page at a time, on the map and in a list with the same weeks. */
export function MapPage({ locale }: { locale: Locale }) {
  const m = islandMessages(locale);
  const a = archiveMessages(locale);
  const [islands, setIslands] = useState<readonly IslandSummary[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'signedOut'>('loading');
  /** The cursor of the next page: undefined before the first, null after the last. */
  const [cursor, setCursor] = useState<string | null>();
  const [broken, setBroken] = useState(false);
  const onBroken = useCallback(() => setBroken(true), []);
  const next = useRef<string | null>(undefined);
  const busy = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  /** The week that gets the focus once it is in the list, after the button that loads more. */
  const focusOn = useRef<number>(undefined);

  const keepFocus = useKeepFocus('qm-content');

  const load = useCallback(async () => {
    if (busy.current || next.current === null) return;
    busy.current = true;
    setState('loading');
    const from = next.current === undefined ? '' : `&cursor=${encodeURIComponent(next.current)}`;
    const r = await call<IslandPage>(`/gamification/v1/islands?limit=${PAGE}${from}`, { signal: AbortSignal.timeout(LOAD_MS) });
    // After a failure only the button tries again, or the map would ask at every move.
    busy.current = !r.ok;
    if (!r.ok) return setState(loadFailure(r.problem.status));
    next.current = r.body.nextCursor;
    setCursor(r.body.nextCursor);
    setIslands((known) => [...known, ...r.body.items.filter((i) => known.every((k) => k.weekStart !== i.weekStart))]);
    setState('ready');
  }, []);
  useEffect(() => void load(), [load]);
  const again = () => {
    busy.current = false;
    void load();
  };
  useEffect(() => {
    if (focusOn.current === undefined || islands.length <= focusOn.current) return;
    list.current?.querySelectorAll('a')[focusOn.current]?.focus();
    focusOn.current = undefined;
  }, [islands]);

  const onEnd = useCallback(() => void load(), [load]);
  const onPick = useCallback((weekStart: string) => window.location.assign(reviewHref(locale, weekStart)), [locale]);

  if (state === 'signedOut') return <SignInPrompt locale={locale} page />;
  const toIsland = (
    <p className="qm-actions">
      <a className="qm-button qm-button-secondary" href={`/${locale}/island`}>
        {a.toIsland}
      </a>
    </p>
  );
  if (islands.length === 0) {
    if (state === 'loading') return (
        <div className="qm-map">
          <p role="status" className="qm-island-hold">
            {a.mapLoading}
          </p>
        </div>
      );
    if (state === 'ready') {
      return (
        <div className="qm-card qm-island-next">
          <Pip size={88} />
          <div>
            <p>{a.mapEmpty}</p>
            {toIsland}
          </div>
        </div>
      );
    }
    return (
      <div className="qm-notice">
        <p role="status">{a.mapFailed}</p>
        <button ref={keepFocus} type="button" onClick={again}>
          {m.retry}
        </button>
      </div>
    );
  }
  return (
    <div className="qm-map">
      <div className="qm-map-sea">
        {broken ? (
          <p role="status" className="qm-notice">
            {a.noMap}
          </p>
        ) : (
          <MapStage islands={islands} onPick={onPick} onEnd={onEnd} onBroken={onBroken} m={m} a={a} />
        )}
        {toIsland}
      </div>
      <section className="qm-card">
        <h2>{a.weeks}</h2>
        <p>{a.weeksHint}</p>
        <ul ref={list} className="qm-island-list">
          {islands.map((i) => (
            <li key={i.weekStart}>
              <a href={reviewHref(locale, i.weekStart)}>{weekName(i.weekStart, locale, m)}</a>
              <span>
                {m.level(i.level)}
                {i.xp > 0 ? ` · ${a.xp(i.xp)}` : null}
              </span>
            </li>
          ))}
        </ul>
        <p role="status">{state === 'loading' ? a.loadingOlder : state === 'failed' ? a.olderFailed : null}</p>
        {cursor === null ? null : (
          <button
            type="button"
            aria-disabled={state === 'loading'}
            onClick={() => {
              focusOn.current = islands.length;
              if (state !== 'loading') again();
            }}
          >
            {state === 'failed' ? m.retry : a.showOlder}
          </button>
        )}
      </section>
    </div>
  );
}
