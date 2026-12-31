import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import 'katex/dist/katex.min.css';
import '../../../../features/exams/exams.css';
import '../../../../features/exercises/exercises.css';
import '../../../../features/lessons/lessons.css';
import '../../../../features/practice/practice.css';
import { PageTop } from '../../../../components/shell/page-top';
import { shellMessages } from '../../../../components/shell/messages';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { mistakesMessages } from '../../../../features/mistakes/messages';
import { MistakesView } from '../../../../features/mistakes/mistakes-view';
import { studentId } from '../../../../features/practice/student-id';
import { isLocale } from '../../../../i18n/config';

type Params = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { locale } = await params;
  return isLocale(locale) ? { title: { absolute: `${mistakesMessages(locale).title} · Formla` } } : {};
}

export default async function MistakesPage({ params }: Params) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <PageTop heading={mistakesMessages(locale).title} />
      <ModuleGate module="exams" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <MistakesView locale={locale} owner={await studentId()} />
      </ModuleGate>
    </>
  );
}
