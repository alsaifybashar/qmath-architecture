import { notFound } from 'next/navigation';
import { LessonView } from '../../../../../../../features/lessons/views';
import { isLocale } from '../../../../../../../i18n/config';

/** Lessons are static files: this page never calls a module API to render (CLAUDE.md §2.10). */
export default async function LessonPage({ params }: { params: Promise<{ locale: string; courseId: string; lessonId: string }> }) {
  const { locale, courseId, lessonId } = await params;
  if (!isLocale(locale)) notFound();
  return <LessonView locale={locale} courseId={courseId} lessonId={lessonId} />;
}
