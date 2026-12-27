'use client';

import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Locale } from '../../i18n/config';
import { isLesson, lessonHref, loadBundle, type Outline, type OutlineLesson } from './bundles';
import { lessonMessages } from './messages';
import { lessonsOf } from './progress';

const LOOK_BACK = 5;
const QUESTIONS = 3;
const FILE_TIMEOUT_MS = 5_000;

/** `html` is one object for as long as the page is open: React writes the HTML again for a new one, which closes the answer. */
type Earlier = { lesson: OutlineLesson; html: { __html: string } };

/** One random question from each of the nearest lessons that have one. A lesson that cannot be read is like one without questions. */
async function findQuestions(outline: Outline, lessonId: string, locale: Locale, live: () => boolean): Promise<Earlier[]> {
  const lessons = lessonsOf(outline);
  const here = lessons.findIndex((l) => l.lessonId === lessonId);
  const before = lessons.slice(Math.max(here - LOOK_BACK, 0), here).reverse();
  const found: Earlier[] = [];
  const { questionBlocks } = await import('@qmath/render');
  for (const lesson of before) {
    if (!live() || found.length === QUESTIONS) break;
    if (lesson.premium || lesson.bundlePath === undefined) continue;
    const file = await loadBundle(lesson.bundlePath, isLesson, (path) => fetch(path, { signal: AbortSignal.timeout(FILE_TIMEOUT_MS) }));
    if (file.state !== 'ok') continue;
    const questions = questionBlocks(file.data.body, locale);
    const question = questions[Math.floor(Math.random() * questions.length)];
    if (question) found.push({ lesson, html: { __html: question.html } });
  }
  return found;
}

/** README §9: the section is an extra, so a failure while it is drawn leaves it out. */
class LeftOut extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

interface Props {
  locale: Locale;
  outline: Outline;
  lessonId: string;
}

/**
 * Questions from the lessons before this one, from their static files: no API is asked, and nothing is sent or stored
 * (CLAUDE.md §2.10). Mount it once the lesson is on the page.
 */
export function EarlierQuestions(props: Props) {
  return (
    <LeftOut>
      <Questions {...props} />
    </LeftOut>
  );
}

function Questions({ locale, outline, lessonId }: Props) {
  const m = lessonMessages(locale);
  const [questions, setQuestions] = useState<Earlier[]>([]);
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    findQuestions(outline, lessonId, locale, () => live).then(
      (found) => {
        // With the end of the lesson in view, or above it, the section would push "Mark as done" away from the student.
        if (live && place.current && place.current.getBoundingClientRect().top >= window.innerHeight) setQuestions(found);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [outline, lessonId, locale]);
  // Without questions the empty element still tells where the lesson ends.
  if (questions.length === 0) return <div ref={place} />;
  return (
    <section className="qm-earlier" aria-labelledby="qm-earlier">
      <h2 id="qm-earlier">{m.earlier}</h2>
      <p>{m.earlierNote}</p>
      {questions.map(({ lesson, html }) => (
        <div key={lesson.lessonId}>
          <div className="qm-lesson-body" dangerouslySetInnerHTML={html} />
          <a href={lessonHref(locale, outline.courseId, lesson.lessonId)}>{m.fromLesson(lesson.title)}</a>
        </div>
      ))}
    </section>
  );
}
