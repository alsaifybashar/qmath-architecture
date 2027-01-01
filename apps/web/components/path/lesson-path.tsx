import { lessonMessages } from '../../features/lessons/messages';
import { courseHref, coursesHref, lessonHref, practiceHref, type Outline, type OutlineLesson } from '../../features/lessons/bundles';
import { lessonsOf, type DoneLessons } from '../../features/lessons/progress';
import type { Locale } from '../../i18n/config';
import { useShown } from '../shell/module-status';
import { pathMessages } from './messages';
import './path.css';

const TICK = 'M5 12.5l4.5 4.5L19 7.5';
const STAR = 'M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z';
const LOCK = 'M6 11h12v9H6zM8.5 11V7.5a3.5 3.5 0 017 0V11';
/** How many lessons stand after the current one. */
const COMING = 3;

interface PathProps {
  outline: Outline;
  /** Undefined when the progress could not be read: then no lesson is marked. */
  done: DoneLessons | undefined;
  /** The ID of the first lesson that is not done and that the student can open. */
  current: string | undefined;
  locale: Locale;
}

/** Where the student is in the chapter: the last done lesson, the current one and the next three. The course page has them all, and the card around this has the name of the course. */
export function LessonPath({ outline, done, current, locale }: PathProps) {
  const m = pathMessages(locale);
  const lm = lessonMessages(locale);
  const chapters = outline.chapters.filter((c) => c.lessons.length > 0);
  const practice = useShown('adaptive');
  const left = chapters.findIndex((c) => c.lessons.some((l) => (current === undefined ? !done?.has(l.lessonId) : l.lessonId === current)));
  const at = left === -1 ? chapters.length - 1 : left;
  const chapter = chapters[at];
  if (!chapter) return null;
  const next = chapters[at + 1];
  const facts = chapters.length > 1 ? [m.chapter(at + 1, chapters.length), done && lm.lessonsDone(chapter.lessons.filter((l) => done.has(l.lessonId)).length, chapter.lessons.length)].filter(Boolean) : [];
  return (
    <section className="qm-path" aria-labelledby="qm-path">
      <div className="qm-path-head">
        <h2 id="qm-path" className={chapter.title === outline.title ? 'qm-path-sr' : undefined}>
          {chapter.title}
        </h2>
        {facts.length > 0 ? <p>{facts.join(' · ')}</p> : null}
      </div>
      {done ? null : <p className="qm-path-note">{m.progressDown}</p>}
      {done && current === undefined && left !== -1 ? (
        <div className="qm-path-note">
          <p>{m.blocked}</p>
          <p className="qm-actions">
            {practice ? (
              <a className="qm-button qm-button-secondary" href={practiceHref(locale, outline.courseId)}>
                {lm.practise}
              </a>
            ) : null}
            <a className="qm-button qm-button-secondary" href={coursesHref(locale)}>
              {m.toCourses}
            </a>
          </p>
        </div>
      ) : null}
      <Nodes outline={outline} lessons={chapter.lessons} done={done} current={current} locale={locale} />
      <div className="qm-path-end">
        {next ? <h3>{m.upNext(next.title)}</h3> : null}
        <a href={courseHref(locale, outline.courseId)}>{m.allLessons}</a>
      </div>
    </section>
  );
}

function Nodes({ outline, lessons, done, current, locale }: PathProps & { lessons: readonly OutlineLesson[] }) {
  const m = pathMessages(locale);
  const billing = useShown('billing');
  // shortcut: the page does not know the tier, only that the student was led past a premium lesson. Upgrade when a premium student is led past one, or when a route tells the page the tier.
  const all = lessonsOf(outline);
  const closed = done !== undefined && (current === undefined || all.slice(0, all.findIndex((l) => l.lessonId === current)).some((l) => l.premium && !done.has(l.lessonId)));
  const at = lessons.findIndex((l) => (current === undefined ? !done?.has(l.lessonId) : l.lessonId === current));
  const before = (at === -1 ? lessons : lessons.slice(0, at)).filter((l) => done?.has(l.lessonId)).slice(-1);
  const shown = at === -1 ? before : [...before, ...lessons.slice(at, at + 1 + COMING)];
  return (
    // Safari drops the list without its markers, unless the role says it.
    <ol role="list" className="qm-path-nodes" aria-labelledby="qm-path">
      {shown.map((l) => {
        const state = l.lessonId === current ? 'current' : done?.has(l.lessonId) ? 'done' : 'open';
        const premium = l.premium && billing;
        const icon = state === 'done' ? TICK : state === 'current' ? STAR : premium && closed ? LOCK : undefined;
        return (
          <li key={l.lessonId}>
            <a href={lessonHref(locale, outline.courseId, l.lessonId)} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
              <span className="qm-path-node">
                {icon ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d={icon} />
                  </svg>
                ) : null}
              </span>
              <span className="qm-path-title">
                {l.title}
                {done && state !== 'current' ? <span className="qm-path-sr">, {state === 'done' ? m.done : m.notDone}</span> : null}
                {premium ? <span className="qm-badge"> {lessonMessages(locale).premiumBadge}</span> : null}
              </span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}
