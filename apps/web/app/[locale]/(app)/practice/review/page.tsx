import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import 'katex/dist/katex.min.css';
import '../../../../../features/exams/exams.css';
import '../../../../../features/exercises/exercises.css';
import '../../../../../features/lessons/lessons.css';
import '../../../../../features/practice/practice.css';
import { shellMessages } from '../../../../../components/shell/messages';
import { ModuleGate } from '../../../../../components/shell/module-gate';
import { practiceMessages } from '../../../../../features/practice/messages';
import { ReviewView } from '../../../../../features/practice/review-view';
import { studentId } from '../../../../../features/practice/student-id';
import { isLocale } from '../../../../../i18n/config';

type Params = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { locale } = await params;
  return isLocale(locale) ? { title: { absolute: `${practiceMessages(locale).reviewTitle} · Formla` } } : {};
}

export default async function ReviewPage({ params }: Params) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <h1>{practiceMessages(locale).reviewTitle}</h1>
      <ModuleGate module="adaptive" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <ReviewView locale={locale} owner={await studentId()} />
      </ModuleGate>
    </>
  );
}
