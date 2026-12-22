'use client';

import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import { SignInPrompt, loadFailure } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { BUILDING_COST, BUILDING_TYPES, cityApi, gridSize, occupancy, type Achievement, type City, type PointsSummary } from './api';
import { cityMessages, type CityMessages } from './messages';

const ICON: Record<string, string> = { house: '🏠', park: '🌳', school: '🏫', library: '📚' };

function Achievements({ items, locale, m }: { items: Achievement[]; locale: Locale; m: CityMessages }) {
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  return (
    <section aria-labelledby="qm-achievements">
      <h2 id="qm-achievements">{m.achievementsHeading}</h2>
      <ul className="qm-achievements">
        {items.map((a) => (
          <li key={a.achievementId} data-unlocked={a.unlockedAt !== undefined}>
            <strong>{a.title[locale]}</strong>
            {a.unlockedAt ? (
              <span> · {m.unlocked(date.format(new Date(a.unlockedAt)))}</span>
            ) : (
              <>
                <progress value={a.progress.current} max={a.progress.target} aria-label={a.title[locale]} />
                <span> {m.progress(a.progress.current, a.progress.target)}</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The city, drawn in the browser from `GET /api/gamification/v1/city` (README §5.9). Buildings grow in when they
 * appear; placing one spends build points and is checked again by the server. If the module is down, the page shows a
 * quiet placeholder and nothing else is affected.
 */
export function CityView({ locale }: { locale: Locale }) {
  const m = cityMessages(locale);
  const [city, setCity] = useState<City | 'signedOut' | 'failed'>();
  const [achievements, setAchievements] = useState<Achievement[]>();
  const [points, setPoints] = useState<PointsSummary>();
  const [selected, setSelected] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [cursor, setCursor] = useState({ x: 0, y: 0 });

  const load = useCallback(() => {
    void cityApi.city().then((r) => setCity(r.ok ? r.body : loadFailure(r.status)));
    void cityApi.achievements().then((r) => r.ok && setAchievements(r.body.items));
    void cityApi.points().then((r) => r.ok && setPoints(r.body));
  }, []);
  useEffect(load, [load]);

  async function place(x: number, y: number) {
    if (selected === undefined || busy) return;
    setBusy(true);
    const result = await cityApi.place(selected, x, y);
    setBusy(false);
    const name = m.buildings[selected] ?? selected;
    if (result.ok) {
      setCity(result.body);
      setNotice(m.placed(name));
      return;
    }
    // A refusal or a timeout means our copy may be stale (another tab, a placement that landed late): reload.
    setNotice(result.status === 409 ? m.taken : m.placeFailed);
    load();
  }

  function move(event: KeyboardEvent<HTMLDivElement>, size: number) {
    const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const delta = step[event.key];
    if (!delta) return;
    event.preventDefault();
    const x = Math.min(size - 1, Math.max(0, cursor.x + delta[0]));
    const y = Math.min(size - 1, Math.max(0, cursor.y + delta[1]));
    setCursor({ x, y });
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-cell="${x},${y}"]`)?.focus();
  }

  if (city === undefined) return <p role="status">{m.loading}</p>;
  if (city === 'signedOut') return <SignInPrompt locale={locale} />;
  if (city === 'failed') {
    return (
      <div className="qm-notice">
        <p>{m.placeholder}</p>
        <button type="button" onClick={load}>
          {m.retry}
        </button>
      </div>
    );
  }

  const size = gridSize(city.level);
  const taken = occupancy(city);
  const canBuild = selected !== undefined && !busy && city.buildPoints >= (BUILDING_COST[selected] ?? Infinity);
  const order = new Map([...city.buildings].sort((a, b) => (a.placedAt ?? '').localeCompare(b.placedAt ?? '')).map((b, i) => [`${b.x},${b.y}`, i]));
  return (
    <>
      <p className="qm-city-stats">
        <strong key={`level-${city.level}`} className="qm-city-pop">
          {m.level(city.level)}
        </strong>
        <span key={`pop-${city.population}`} className="qm-city-pop">
          {m.population(city.population)}
        </span>
        <span>{m.buildPoints(city.buildPoints)}</span>
      </p>
      <p>{m.howToEarn}</p>
      <fieldset className="qm-city-palette">
        <legend>{m.chooseBuilding}</legend>
        {BUILDING_TYPES.map((type) => {
          const cost = BUILDING_COST[type] ?? 0;
          return (
            <label key={type}>
              <input type="radio" name="building" value={type} checked={selected === type} disabled={city.buildPoints < cost} onChange={() => setSelected(type)} />
              <span aria-hidden="true">{ICON[type]}</span> {m.buildings[type]} ({m.cost(cost)})
            </label>
          );
        })}
      </fieldset>
      <p role="status" className="qm-city-notice">
        {notice}
      </p>
      {/* One tab stop for the whole map; arrow keys move between plots (roving tabindex). */}
      <div role="group" aria-label={m.grid} className="qm-city-grid" style={{ gridTemplateColumns: `repeat(${size}, 1fr)` }} onKeyDown={(e) => move(e, size)}>
        {Array.from({ length: size * size }, (_, i) => {
          const x = i % size;
          const y = Math.floor(i / size);
          const building = taken.get(`${x},${y}`);
          const label = building ? (m.buildings[building.buildingType] ?? building.buildingType) : undefined;
          const usable = building === undefined && canBuild;
          return (
            <button
              key={`${x},${y}`}
              type="button"
              className="qm-city-cell"
              data-cell={`${x},${y}`}
              tabIndex={x === Math.min(cursor.x, size - 1) && y === Math.min(cursor.y, size - 1) ? 0 : -1}
              aria-label={m.cell(x, y, label)}
              aria-disabled={!usable}
              onFocus={() => setCursor({ x, y })}
              onClick={() => usable && void place(x, y)}
            >
              {building ? (
                <span aria-hidden="true" className="qm-city-building" style={{ animationDelay: `${Math.min(order.get(`${x},${y}`) ?? 0, 10) * 40}ms` }}>
                  {ICON[building.buildingType] ?? '🏢'}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {achievements ? <Achievements items={achievements} locale={locale} m={m} /> : null}
      {points ? (
        <section aria-labelledby="qm-points">
          <h2 id="qm-points">{m.pointsHeading}</h2>
          <p>{m.pointsTotal(points.total)}</p>
          <ul>
            {points.bySource.map((s) => (
              <li key={s.source}>
                {m.sources[s.source] ?? s.source}: {s.points}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
