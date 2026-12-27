import { useCallback, useState, type KeyboardEvent } from 'react';
import type { Locale } from '../../../i18n/config';
import { STEPS, WEEKS, addDays, byDate, dayFormat, datesBetween, firstShown, minutes, stepOf, type Metric, type StudyDay } from './days';
import type { ProgressMessages } from './messages';

const MOVES: Readonly<Record<string, number>> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };

export function MetricSwitch({ metric, onMetric, m }: { metric: Metric; onMetric: (metric: Metric) => void; m: ProgressMessages }) {
  return (
    <div role="group" aria-label={m.metric} className="qm-progress-switch">
      {(['xp', 'focusMin'] as const).map((value) => (
        <button key={value} type="button" aria-pressed={metric === value} onClick={() => onMetric(value)}>
          {value === 'xp' ? 'XP' : m.focus}
        </button>
      ))}
    </div>
  );
}

/** The last 53 weeks: a row for each weekday, a column for each week, one tab stop. */
export function Heatmap({ days, today, metric, locale, m }: { days: readonly StudyDay[]; today: string; metric: Metric; locale: Locale; m: ProgressMessages }) {
  const [chosen, setChosen] = useState(today);
  const toToday = useCallback((box: HTMLDivElement | null) => {
    if (box) box.scrollLeft = box.scrollWidth;
  }, []);
  const first = firstShown(today);
  const found = byDate(days);
  const longDate = dayFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const shortDay = dayFormat(locale, { weekday: 'short' });
  const month = dayFormat(locale, { month: 'short' });
  const label = (date: string) => {
    const day = found.get(date);
    return day ? m.dayValues(longDate(date), day.xp, minutes(day.focusMin)) : m.dayEmpty(longDate(date));
  };

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const to = event.key === 'Home' ? first : event.key === 'End' ? today : event.key in MOVES ? addDays(chosen, MOVES[event.key] ?? 0) : undefined;
    if (to === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (to >= first && to <= today) event.currentTarget.querySelector<HTMLElement>(`[data-date="${to}"]`)?.focus();
  }

  return (
    <>
      <div className="qm-progress-scroll" ref={toToday}>
        <div className="qm-progress-heat">
          <div aria-hidden="true" className="qm-progress-week">
            <span />
            {Array.from({ length: WEEKS }, (_, week) => {
              const start = addDays(first, week * 7);
              // The month that begins in this week, with the year in January.
              const begins = datesBetween(start, addDays(start, 6)).find((d) => d.endsWith('-01') && d <= today);
              return <span key={week}>{begins ? `${month(begins)}${begins.endsWith('-01-01') ? ` ${begins.slice(0, 4)}` : ''}` : null}</span>;
            })}
          </div>
          <div role="grid" aria-label={days.length === 0 ? m.heatmap : `${m.heatmap} ${m.sameInTable}`} onKeyDown={move}>
            {Array.from({ length: 7 }, (_, row) => (
              <div role="row" key={row} className="qm-progress-week">
                <span aria-hidden="true">{shortDay(addDays(first, row))}</span>
                {Array.from({ length: WEEKS }, (_, week) => addDays(first, week * 7 + row))
                  .filter((date) => date <= today)
                  .map((date) => (
                    <span
                      key={date}
                      role="gridcell"
                      data-date={date}
                      data-step={stepOf(found.get(date)?.[metric] ?? 0, metric)}
                      aria-label={label(date)}
                      aria-selected={date === chosen}
                      title={label(date)}
                      tabIndex={date === chosen ? 0 : -1}
                      onFocus={() => setChosen(date)}
                      onClick={(event) => event.currentTarget.focus()}
                    />
                  ))}
              </div>
            ))}
          </div>
        </div>
      </div>
      <p className="qm-progress-chosen">{label(chosen)}</p>
      <p className="qm-progress-legend">
        {m.legend}
        {STEPS[metric].map((from, i, steps) => (
          <span key={from}>
            <span aria-hidden="true" data-step={i + 1} />
            {steps[i + 1] ? `${from}–${(steps[i + 1] ?? 0) - 1}` : `${from}+`} {metric === 'xp' ? 'XP' : 'min'}
          </span>
        ))}
      </p>
    </>
  );
}
