import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../../../../components/shell/page-metadata';
import { lessonMessages } from '../../../../../../../features/lessons/messages';
import { LessonView } from '../../../../../../../features/lessons/views';
import { studentId } from '../../../../../../../features/practice/student-id';
import { isLocale } from '../../../../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => lessonMessages(locale).coursesHeading);

/** Lessons are static files: this page never calls a module API to render (CLAUDE.md §2.10). `owner` is read from the cookie. */
export default async function LessonPage({ params }: { params: Promise<{ locale: string; courseId: string; lessonId: string }> }) {
  const { locale, courseId, lessonId } = await params;
  if (!isLocale(locale)) notFound();
  return <LessonView locale={locale} courseId={courseId} lessonId={lessonId} owner={await studentId()} />;
}
