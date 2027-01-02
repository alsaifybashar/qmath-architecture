import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../../components/shell/page-metadata';
import { lessonMessages } from '../../../../../features/lessons/messages';
import { CourseOutlineView } from '../../../../../features/lessons/views';
import { studyMapOn } from '../../../../../features/study-map/enabled';
import { isLocale } from '../../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => lessonMessages(locale).coursesHeading);

export default async function CoursePage({ params }: { params: Promise<{ locale: string; courseId: string }> }) {
  const { locale, courseId } = await params;
  if (!isLocale(locale)) notFound();
  return <CourseOutlineView locale={locale} courseId={courseId} studyMap={studyMapOn()} />;
}
