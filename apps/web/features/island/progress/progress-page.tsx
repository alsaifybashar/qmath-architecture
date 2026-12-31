'use client';

import type { GamificationComponents } from '@qmath/contracts/api';
import { useEffect, useState, type ReactNode } from 'react';
import { isAvailable } from '../../../components/shell/client-config';
import { ModuleGate } from '../../../components/shell/module-gate';
import { shellMessages } from '../../../components/shell/messages';
import { useConfigSettled, useModuleStatuses } from '../../../components/shell/module-status';
import { SignInPrompt } from '../../../components/shell/sign-in-prompt';
import type { Locale } from '../../../i18n/config';
import { topicsById } from '../../dashboard/api';
import { dashboardMessages } from '../../dashboard/messages';
import { catalogPath, isCatalog } from '../../lessons/bundles';
import { useBundle } from '../../lessons/use-bundle';
import { stockholmDate } from '../../practice/review-set';
import { loadIsland, useStudy } from '../focus/store';
import { useKeepFocus } from '../keep-focus';
import { islandMessages } from '../messages';
import { MonthCard } from './cards';
import { dayFormat, firstShown, minutes, total, type MasteryList, type Metric, type Progress } from './days';
import { Heatmap, MetricSwitch } from './heatmap';
import { progressMessages, type ProgressMessages } from './messages';
import { masteryText, STRONG } from './strength';
import { useAnswer, type Answer } from './use-answer';

type Achievement = GamificationComponents['schemas']['Achievement'];
type NameOf = (topicId: string) => string;

function Loaded<T extends object>({ answer, busy, failed, again, heading, locale, m, children }: { answer: Answer<T>; busy: boolean; failed: string; again: () => void; heading: string; locale: Locale; m: ProgressMessages; children: (body: T) => ReactNode }) {
  const keepFocus = useKeepFocus(heading);
  if (typeof answer === 'object') return children(answer);
  if (answer === undefined) return <p role="status">{m.loading}</p>;
  return (
    <div className="qm-notice">
      {/* The button stays while it loads, and keeps the keyboard focus. */}
      <p role="status">{busy ? m.loading : failed}</p>
      <button ref={keepFocus} type="button" aria-disabled={busy} onClick={busy ? undefined : again}>
        {islandMessages(locale).retry}
      </button>
    </div>
  );
}

function StudyDays({ progress, metric, onMetric, locale, m }: { progress: Progress; metric: Metric; onMetric: (metric: Metric) => void; locale: Locale; m: ProgressMessages }) {
  // A device clock that is behind must not hide the newest day.
  const today = [stockholmDate(), ...progress.days.map((d) => d.date)].reduce((a, b) => (a > b ? a : b));
  const days = progress.days.filter((d) => d.date >= firstShown(today));
  const date = dayFormat(locale, { dateStyle: 'medium' });
  return (
    <section className="qm-card qm-progress-wide" aria-labelledby="qm-progress-year">
      <h2 id="qm-progress-year" tabIndex={-1}>{m.yearHeading}</h2>
      <dl className="qm-progress-totals">
        <div>
          <dt>{m.totalXp}</dt>
          <dd className="qm-number">{total(days, 'xp').toLocaleString(locale)}</dd>
        </div>
        <div>
          <dt>{m.totalFocus}</dt>
          <dd className="qm-number">{minutes(total(days, 'focusMin'))}</dd>
        </div>
        <div>
          <dt>{m.totalDays}</dt>
          <dd className="qm-number">{days.length}</dd>
        </div>
      </dl>
      {days.length === 0 ? <p>{m.noStudy}</p> : <MetricSwitch metric={metric} onMetric={onMetric} m={m} />}
      <Heatmap days={days} today={today} metric={metric} locale={locale} m={m} />
      {days.length === 0 ? null : (
        <details>
          <summary>{m.showTable}</summary>
          <table>
            <caption>{m.tableCaption}</caption>
            <thead>
              <tr>
                <th scope="col">{m.date}</th>
                <th scope="col">XP</th>
                <th scope="col">{m.focus}</th>
              </tr>
            </thead>
            <tbody>
              {days
                .map((d) => (
                  <tr key={d.date}>
                    <th scope="row">{date(d.date)}</th>
                    <td>{d.xp}</td>
                    <td>{minutes(d.focusMin)}</td>
                  </tr>
                ))
                .reverse()}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}

function Topics({ topics, nameOf, m }: { topics: Progress['topics']; nameOf: NameOf; m: ProgressMessages }) {
  const max = (metric: Metric) => Math.max(1, ...topics.map((t) => t[metric]));
  const [maxXp, maxFocus] = [max('xp'), max('focusMin')];
  return (
    <section className="qm-card" aria-labelledby="qm-progress-topics">
      <h2 id="qm-progress-topics">{m.topicsHeading}</h2>
      <p>{topics.length === 0 ? m.noTopics : m.topicsHint}</p>
      <ul className="qm-progress-topics">
        {topics.map((t) => (
          <li key={t.topicId}>
            <strong>{nameOf(t.topicId)}</strong>
            <span>XP</span>
            <progress aria-hidden="true" value={t.xp} max={maxXp} />
            <span>{t.xp}</span>
            <span>{m.focus}</span>
            <progress aria-hidden="true" value={t.focusMin} max={maxFocus} />
            <span>{minutes(t.focusMin)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Strength({ items, nameOf, locale, m }: { items: MasteryList['items']; nameOf: NameOf; locale: Locale; m: ProgressMessages }) {
  return (
    <section className="qm-card" aria-labelledby="qm-progress-strength">
      <h2 id="qm-progress-strength" tabIndex={-1}>{m.strengthHeading}</h2>
      <p>{items.length === 0 ? m.noStrength : m.strengthHint}</p>
      <ul className="qm-progress-topics">
        {[...items]
          .sort((a, b) => b.mastery - a.mastery)
          .map(({ topicId, mastery }) => (
            <li key={topicId} data-strong={mastery >= STRONG}>
              <strong>{nameOf(topicId)}</strong>
              <progress aria-hidden="true" value={mastery} max={1} />
              <span>{masteryText(mastery, locale)}</span>
            </li>
          ))}
      </ul>
    </section>
  );
}

function Achievements({ items, locale, m }: { items: readonly Achievement[]; locale: Locale; m: ProgressMessages }) {
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'Europe/Stockholm' });
  return (
    <section className="qm-card qm-progress-wide" aria-labelledby="qm-progress-achievements">
      <h2 id="qm-progress-achievements" tabIndex={-1}>{m.achievementsHeading}</h2>
      <ul className="qm-progress-topics">
        {items.map(({ achievementId, title, unlockedAt, progress: { current, target } }) => (
          <li key={achievementId} data-strong={Boolean(unlockedAt)}>
            <strong>{title[locale]}</strong>
            <span>{unlockedAt ? m.unlocked : null}</span>
            <progress aria-hidden="true" value={unlockedAt ? target : current} max={target} />
            <span>{unlockedAt ? date.format(new Date(unlockedAt)) : m.countOf(current, target)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** This month, which needs the island because its date is the day of the server, and the rules for XP. */
function ThisMonth({ progress, locale }: { progress: Progress; locale: Locale }) {
  const { island, failure } = useStudy();
  useEffect(() => void loadIsland(), []);
  const m = islandMessages(locale);
  // Holds the row of the two cards while the island is read.
  if (!island && !failure) return <p role="status" className="qm-progress-wide">{progressMessages(locale).loading}</p>;
  return (
    <>
      {island ? <MonthCard days={progress.days} today={island.today.date} locale={locale} /> : null}
      <section className={island ? 'qm-card' : 'qm-card qm-progress-wide'} aria-labelledby="qm-progress-how">
        <h2 id="qm-progress-how">{m.howHeading}</h2>
        <ul className="qm-progress-how">
          {m.how(island?.today.selfReportedMax).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
    </>
  );
}

/** A year of study days and topics from gamification, the strength of each topic from adaptive, and the achievements. Each waits for those above it, at most the 10 s of a request, on purpose, so that nothing shown moves. */
export function ProgressPage({ locale }: { locale: Locale }) {
  const m = progressMessages(locale);
  const statuses = useModuleStatuses();
  const settled = useConfigSettled();
  const days = useAnswer<Progress>('/gamification/v1/progress', settled && isAvailable(statuses, 'gamification'));
  const achieved = useAnswer<{ items: Achievement[] }>('/gamification/v1/achievements', settled && isAvailable(statuses, 'gamification'));
  const strength = useAnswer<MasteryList>('/adaptive/v1/mastery', settled && isAvailable(statuses, 'adaptive'));
  const catalog = useBundle(catalogPath(locale), isCatalog);
  // Here, because the days are taken away while they are read again.
  const [metric, setMetric] = useState<Metric>('xp');
  const [progress, mastery] = [days.answer, strength.answer];
  const { island, failure, returns = 0 } = useStudy();
  // A card shows once all above it has answered or failed, so that no later answer moves it.
  const daysDone = !isAvailable(statuses, 'gamification') || (progress !== undefined && (typeof progress !== 'object' || Boolean(island ?? failure)));
  // Once shown, the cards below stay while the days are read again, but not for another student.
  const [doneAt, setDoneAt] = useState<number>();
  if (daysDone && doneAt !== returns) setDoneAt(returns);
  const belowDays = daysDone || doneAt === returns;
  const strengthDone = belowDays && (!isAvailable(statuses, 'adaptive') || mastery !== undefined);
  if ([progress, mastery, achieved.answer].includes('signedOut')) return <SignInPrompt locale={locale} page />;

  const titles = catalog.state === 'ok' ? topicsById(catalog.data) : undefined;
  // Topics without a title are numbered over both lists, so that a number means the same topic in each.
  const listed = [...(typeof progress === 'object' ? progress.topics : []), ...(typeof mastery === 'object' ? mastery.items : [])];
  const untitled = [...new Set(listed.map((t) => t.topicId))].filter((id) => !titles?.has(id));
  const nameOf: NameOf = (id) => titles?.get(id)?.title ?? dashboardMessages(locale).topic(untitled.indexOf(id) + 1);
  const gate = { locale, messages: shellMessages(locale) };
  return (
    <div className="qm-columns qm-progress">
      <ModuleGate module="gamification" {...gate}>
        <Loaded {...days} heading="qm-progress-year" failed={m.daysFailed} locale={locale} m={m}>
          {(body) => (
            <>
              <StudyDays progress={body} metric={metric} onMetric={setMetric} locale={locale} m={m} />
              <ThisMonth progress={body} locale={locale} />
              {daysDone ? <Topics topics={body.topics} nameOf={nameOf} m={m} /> : null}
            </>
          )}
        </Loaded>
      </ModuleGate>
      {belowDays ? (
        <ModuleGate module="adaptive" {...gate}>
          <Loaded {...strength} heading="qm-progress-strength" failed={m.strengthFailed} locale={locale} m={m}>
            {(body) => <Strength items={body.items} nameOf={nameOf} locale={locale} m={m} />}
          </Loaded>
        </ModuleGate>
      ) : null}
      {/* In maintenance the notice above speaks for this part too. */}
      {strengthDone && isAvailable(statuses, 'gamification') ? (
        <Loaded {...achieved} heading="qm-progress-achievements" failed={m.achievementsFailed} locale={locale} m={m}>
          {(body) => <Achievements items={body.items} locale={locale} m={m} />}
        </Loaded>
      ) : null}
    </div>
  );
}
