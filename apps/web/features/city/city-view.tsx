'use client';

import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import { SignInPrompt, loadFailure } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { BUILDING_COST, BUILDING_TYPES, cityApi, gridSize, occupancy, type Achievement, type City, type PointsSummary } from './api';
import { BuildingIcon } from './icons';
import { cityMessages, type CityMessages } from './messages';

function Achievements({ items, locale, m }: { items: Achievement[]; locale: Locale; m: CityMessages }) {
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  return (
    <section aria-labelledby="qm-achievements" className="qm-card">
      <h2 id="qm-achievements">{m.achievementsHeading}</h2>
      <ul className="qm-city-list">
        {items.map((a) => (
          <li key={a.achievementId}>
            <strong>{a.title[locale]}</strong>
            {a.unlockedAt ? (
              <span className="qm-city-unlocked">
                <svg aria-hidden="true" viewBox="0 0 24 24" className="qm-city-icon">
                  <path d="m5 12.5 4.5 4.5L19 7.5" />
                </svg>
                {m.unlocked(date.format(new Date(a.unlockedAt)))}
              </span>
            ) : (
              <>
                <span>{m.progress(a.progress.current, a.progress.target)}</span>
                <progress value={a.progress.current} max={a.progress.target} aria-label={a.title[locale]} />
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
  const stats = [
    [m.level, city.level],
    [m.population, city.population],
    [m.buildPoints, city.buildPoints],
  ] as const;
  return (
    <div className="qm-city">
      <div className="qm-city-side">
        <div className="qm-card">
          <dl className="qm-city-stats">
            {stats.map(([label, n]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd key={n} className="qm-number qm-city-pop">
                  {n}
                </dd>
              </div>
            ))}
          </dl>
          <p className="qm-city-hint">{m.howToEarn}</p>
        </div>
        <div className="qm-panel qm-city-build">
          <fieldset className="qm-city-palette">
            <legend>{m.chooseBuilding}</legend>
            {BUILDING_TYPES.map((type) => {
              const missing = (BUILDING_COST[type] ?? 0) - city.buildPoints;
              return (
                <label key={type} className="qm-city-tile">
                  <input type="radio" name="building" value={type} checked={selected === type} disabled={missing > 0} onChange={() => setSelected(type)} />
                  <BuildingIcon type={type} />
                  <span>{m.buildings[type]}</span>
                  <small>{m.cost(BUILDING_COST[type] ?? 0)}</small>
                  {missing > 0 ? <small>{m.short(missing)}</small> : null}
                </label>
              );
            })}
          </fieldset>
          <p role="status" className="qm-city-notice">
            {notice}
          </p>
        </div>
      </div>
      <div className="qm-city-map">
        {/* One tab stop for the whole map; arrow keys move between plots (roving tabindex). */}
        <div role="group" aria-label={m.grid} className="qm-city-grid" style={{ gridTemplateColumns: `repeat(${size}, minmax(2.75rem, 1fr))` }} onKeyDown={(e) => move(e, size)}>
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
                  <span className="qm-city-building" style={{ animationDelay: `${Math.min(order.get(`${x},${y}`) ?? 0, 10) * 40}ms` }}>
                    <BuildingIcon type={building.buildingType} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
      {achievements || points ? (
        <div className="qm-card-grid qm-city-rewards">
          {achievements ? <Achievements items={achievements} locale={locale} m={m} /> : null}
          {points ? (
            <section aria-labelledby="qm-points" className="qm-card">
              <h2 id="qm-points">{m.pointsHeading}</h2>
              <p>
                <span className="qm-number">{points.total}</span> {m.pointsTotal}
              </p>
              <ul className="qm-city-list">
                {points.bySource.map((s) => (
                  <li key={s.source}>
                    <strong>{m.sources[s.source] ?? m.otherSource}</strong>
                    <span>{s.points}</span>
                    <progress value={s.points} max={Math.max(points.total, 1)} aria-label={m.sources[s.source] ?? m.otherSource} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
