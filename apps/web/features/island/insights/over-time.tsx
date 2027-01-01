'use client';

import { useState } from 'react';
import type { Locale } from '../../../i18n/config';
import type { Dashboard } from '../../dashboard/api';
import { weekNumber } from '../layout';
import { addDays, dayFormat, minutes, monday, total, type StudyDay } from '../progress/days';
import { masteryPercent, STRONG } from '../progress/strength';
import { AsTable, Chart, CHART, Fold, Line, TALL } from './chart';
import { percent, type Insights } from './insights';
import { insightMessages } from './messages';

type Level = NonNullable<Insights['levels']>[number];
/** First tries in a group of the contract, so in a dot. */
const GROUP = 20;
/** The newest dots, so that they stay apart on a phone. */
const DOTS = 12;

/** Right on the first try, for one level at a time and without a verdict: later topics are often harder. The counts of all levels stand above it, and alone until a level has two dots. */
export function FirstTries({ levels: all, locale }: { levels: readonly Level[]; locale: Locale }) {
  const m = insightMessages(locale);
  const levels = all.filter((l) => l.firstTries > 0);
  const [chosen, setChosen] = useState<Level['difficulty']>();
  const most = levels.reduce<Level | undefined>((best, l) => (best && best.groups.length >= l.groups.length ? best : l), undefined);
  const level = levels.find((l) => l.difficulty === chosen) ?? most;
  if (!level || !most) return null;
  const drawn = most.groups.length > 1;
  const date = dayFormat(locale, { dateStyle: 'medium' });
  const groups = level.groups.slice(-DOTS);
  const [first, last] = [groups[0], groups[groups.length - 1]];
  const said = (g: (typeof groups)[number]) => `${g.right} ${m.of(GROUP)} (${percent(g.right / GROUP)} %)`;
  return (
    <section className="qm-card qm-ins-card" aria-labelledby="qm-first-tries">
      <h2 id="qm-first-tries">{drawn ? m.firstTries : m.rightFirstHeading}</h2>
      <dl className="qm-ins-levels">
        {levels.map(({ difficulty, firstTries, right }) => (
          <div key={difficulty}>
            <dt>{m[difficulty]}</dt>
            <dd>{`${right} ${m.of(firstTries)}`}</dd>
          </div>
        ))}
      </dl>
      {drawn ? (
        <>
          <p className="qm-ins-hint">{m.firstTriesHint}</p>
          <div role="group" aria-label={m.level} className="qm-progress-switch">
            {levels.map(({ difficulty }) => (
              <button key={difficulty} type="button" aria-pressed={difficulty === level.difficulty} onClick={() => setChosen(difficulty)}>
                {m[difficulty]}
              </button>
            ))}
          </div>
          {first && last && groups.length > 1 ? (
            <>
              <Chart label={m.firstTriesLabel(m[level.difficulty], groups.map((g) => `${percent(g.right / GROUP)} %`).join(', '))} ends={[date(first.until), date(last.until)]} height={TALL}>
                <Line height={TALL} dots={groups.map((g, i) => ({ x: i / (groups.length - 1), share: g.right / GROUP, title: `${date(g.until)}: ${said(g)}` }))} />
              </Chart>
              <p className="qm-ins-hint">{m.laterHarder}</p>
              <AsTable name={m.firstTries} head={[m.answersUntil, m.right]} rows={groups.map((g) => [date(g.until), said(g)])} locale={locale} />
            </>
          ) : (
            <p>{m.lineNeeds(level.firstTries, 2 * GROUP)}</p>
          )}
        </>
      ) : null}
    </section>
  );
}

const WEEKS = 8;
/** Tops of the scale of the focus time, in minutes, with a middle that reads well. */
const TOPS = [60, 120, 240, 480, 960, 1920];

/** Focus time and mastery below each other, over the same weeks. Each one shows without the other. */
export function WeeksCard({ days, mastery, today, locale, fold }: { days: readonly StudyDay[] | undefined; mastery: Dashboard['progress'] | undefined; today: string; locale: Locale; fold: boolean }) {
  const m = insightMessages(locale);
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const start = addDays(monday(today), 7 * (i - WEEKS + 1));
    const inWeek = ({ date }: { date: string }) => date >= start && date < addDays(start, 7);
    return { x: (i + 0.5) / WEEKS, name: m.week(weekNumber(start)), focus: total((days ?? []).filter(inWeek), 'focusMin'), mastery: mastery?.findLast(inWeek)?.mastery, open: i === WEEKS - 1 };
  });
  const focus = weeks.reduce((sum, w) => sum + w.focus, 0);
  const dots = weeks.flatMap((w) => (w.mastery === undefined ? [] : [{ x: w.x, share: w.mastery, title: `${w.name}: ${masteryPercent(w.mastery)} %` }]));
  const [from, to] = [dots[0], dots[dots.length - 1]];
  if (focus === 0 && !to) return null;
  const most = Math.max(...weeks.map((w) => w.focus));
  const top = TOPS.find((t) => t >= most) ?? most;
  const band = CHART.width / WEEKS;
  const ends = [weeks[0]?.name ?? '', weeks[WEEKS - 1]?.name ?? ''] as const;
  const columns = [
    ...(focus > 0 ? [{ head: m.focusTime, cell: (w: (typeof weeks)[number]) => minutes(w.focus) }] : []),
    ...(to ? [{ head: m.mastery, cell: (w: (typeof weeks)[number]) => (w.mastery === undefined ? '–' : `${masteryPercent(w.mastery)} %`) }] : []),
  ];
  return (
    <section className="qm-card qm-ins-card" aria-labelledby="qm-weeks">
      <h2 id="qm-weeks">{m.weeksHeading}</h2>
      <p className="qm-ins-hint">{[focus > 0 ? m.focusTotal(minutes(focus), WEEKS) : null, to && to.share < STRONG ? m.masteryNow(masteryPercent(to.share)) : null].filter(Boolean).join(' ')}</p>
      <Fold when={fold} title={m.details}>
        {focus > 0 ? (
          <>
            <h3>{m.focusWeekly}</h3>
            <Chart label={`${m.focusWeekly}: ${weeks.map((w) => minutes(w.focus)).join(', ')}`} scale={[minutes(top), minutes(top / 2), '0']} ends={ends}>
              {weeks.map((w) => (
                <g key={w.name}>
                  <title>{`${w.name}: ${minutes(w.focus)}`}</title>
                  <rect x={(w.x - 0.5 / WEEKS) * CHART.width} width={band} height={CHART.height} fill="transparent" />
                  <rect x={w.x * CHART.width - band / 4} width={band / 2} y={(1 - w.focus / top) * CHART.height} height={(w.focus / top) * CHART.height} rx="4" className="qm-chart-bar" data-open={w.open} />
                </g>
              ))}
            </Chart>
          </>
        ) : null}
        {from && to ? (
          <>
            <h3>{m.masteryWeekly}</h3>
            <Chart label={m.masteryLabel(masteryPercent(from.share), masteryPercent(to.share))} ends={ends}>
              <Line dots={dots} />
            </Chart>
            <p className="qm-ins-hint">{m.masteryHint}</p>
          </>
        ) : null}
        <AsTable name={m.weeksHeading} head={[m.weekHead, ...columns.map((c) => c.head)]} rows={weeks.map((w) => [w.open ? `${w.name} ${m.weekOpen}` : w.name, ...columns.map((c) => c.cell(w))])} locale={locale} />
      </Fold>
    </section>
  );
}
