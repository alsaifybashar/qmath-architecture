import { notFound } from 'next/navigation';
import { CourseOutlineView } from '../../../../../features/lessons/views';
import { isLocale } from '../../../../../i18n/config';

export default async function CoursePage({ params }: { params: Promise<{ locale: string; courseId: string }> }) {
  const { locale, courseId } = await params;
  if (!isLocale(locale)) notFound();
  return <CourseOutlineView locale={locale} courseId={courseId} />;
}
