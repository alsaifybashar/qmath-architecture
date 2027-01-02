import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import 'katex/dist/katex.min.css';
import '../../../../../../features/exams/exams.css';
import '../../../../../../features/exercises/exercises.css';
import '../../../../../../features/lessons/lessons.css';
import '../../../../../../features/practice/practice.css';
import { shellMessages } from '../../../../../../components/shell/messages';
import { ModuleGate } from '../../../../../../components/shell/module-gate';
import { practiceMessages } from '../../../../../../features/practice/messages';
import { PracticeTop, PracticeView } from '../../../../../../features/practice/practice-view';
import { studentId } from '../../../../../../features/practice/student-id';
import { studyMapOn } from '../../../../../../features/study-map/enabled';
import { StudyPresence } from '../../../../../../features/study-map/presence';
import { isLocale } from '../../../../../../i18n/config';

/** `/practice/{courseId}` or `/practice/{courseId}/{topicId}`: in the path, because signing in returns to the path only. */
type Params = { params: Promise<{ locale: string; courseId: string; topic?: string[] }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { locale } = await params;
  return isLocale(locale) ? { title: { absolute: `${practiceMessages(locale).title} · Formla` } } : {};
}

export default async function PracticePage({ params }: Params) {
  const { locale, courseId, topic = [] } = await params;
  if (!isLocale(locale) || topic.length > 1) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <PracticeTop locale={locale} courseId={courseId} />
      {studyMapOn() ? <StudyPresence courseId={courseId} /> : null}
      <ModuleGate module="adaptive" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <PracticeView locale={locale} owner={await studentId()} courseId={courseId} topicId={topic[0]} />
      </ModuleGate>
    </>
  );
}
