import { lessonMessages } from '../../features/lessons/messages';
import { courseHref, coursesHref, lessonHref, practiceHref, type Outline, type OutlineLesson } from '../../features/lessons/bundles';
import type { DoneLessons } from '../../features/lessons/progress';
import type { Locale } from '../../i18n/config';
import { Pip } from '../mascot/pip';
import { useShown } from '../shell/module-status';
import { pathMessages } from './messages';
import './path.css';

/** How many lessons of the chapter after the current one are shown. */
const PREVIEW = 2;

const TICK = 'M5 12.5l4.5 4.5L19 7.5';
const STAR = 'M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z';

interface PathProps {
  outline: Outline;
  /** Undefined when the progress could not be read: then no lesson is marked. */
  done: DoneLessons | undefined;
  /** The ID of the first lesson that is not done and that the student can open. */
  current: string | undefined;
  locale: Locale;
}

/** The chapter the student is in as a path of lessons, and the start of the next one. The course page has them all. */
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
  const nodes = { done, current, locale, courseId: outline.courseId };
  return (
    <section className="qm-path" aria-labelledby="qm-path">
      <div className="qm-path-banner">
        <div>
          <p>
            {outline.title} · {m.chapter(at + 1, chapters.length)}
          </p>
          <h2 id="qm-path">{chapter.title}</h2>
          <p>{done ? lm.lessonsDone(chapter.lessons.filter((l) => done.has(l.lessonId)).length, chapter.lessons.length) : lm.lessonCount(chapter.lessons.length)}</p>
        </div>
        <a href={courseHref(locale, outline.courseId)}>{m.allLessons}</a>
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
      <Nodes lessons={chapter.lessons} label="qm-path" {...nodes} />
      {next ? (
        <>
          <h3 id="qm-path-next" className="qm-path-divider">
            <span>{m.upNext(next.title)}</span>
          </h3>
          <Nodes lessons={next.lessons.slice(0, PREVIEW)} label="qm-path-next" {...nodes} />
        </>
      ) : null}
    </section>
  );
}

function Nodes({ lessons, label, done, current, locale, courseId }: Omit<PathProps, 'outline'> & { lessons: readonly OutlineLesson[]; label: string; courseId: string }) {
  const m = pathMessages(locale);
  const billing = useShown('billing');
  return (
    // Safari drops the list without its markers, unless the role says it.
    <ol role="list" className="qm-path-nodes" aria-labelledby={label}>
      {lessons.map((l) => {
        const state = l.lessonId === current ? 'current' : done?.has(l.lessonId) ? 'done' : 'open';
        return (
          <li key={l.lessonId}>
            <a href={lessonHref(locale, courseId, l.lessonId)} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
              {state === 'current' ? <span className="qm-path-start">{m.start}</span> : null}{' '}
              <span className="qm-path-node">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d={state === 'done' ? TICK : STAR} />
                </svg>
              </span>
              <span className="qm-path-title">{l.title}</span>
              {done && state !== 'current' ? <span className="qm-path-sr">, {state === 'done' ? m.done : m.notDone}</span> : null}
              {l.premium && billing ? <span className="qm-badge"> {lessonMessages(locale).premiumBadge}</span> : null}
            </a>
            {state === 'current' ? (
              <span className="qm-path-pip">
                <Pip size={96} />
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
