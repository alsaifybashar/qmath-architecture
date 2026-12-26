import type { Locale } from '../../i18n/config';
import type { TopicLesson } from '../search/topic-lessons';
import { dashboardMessages } from './messages';

/** A topic without an exercise to practise. The word for a lesson takes up its place before the link is there, so that no row moves. */
export function TopicLessonName({ name, lesson, locale }: { name: string; lesson: TopicLesson | undefined; locale: Locale }) {
  const text = (
    <>
      {name} <small>{dashboardMessages(locale).lesson}</small>
    </>
  );
  return lesson ? (
    <a className="qm-dash-lesson" href={lesson.href}>
      {text}
    </a>
  ) : (
    <span className="qm-dash-lesson">{text}</span>
  );
}
