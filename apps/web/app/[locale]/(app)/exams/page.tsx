import { notFound } from 'next/navigation';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { PageTop } from '../../../../components/shell/page-top';
import { shellMessages } from '../../../../components/shell/messages';
import { examMessages } from '../../../../features/exams/messages';
import { ExamTemplates } from '../../../../features/exams/templates';
import { studentId } from '../../../../features/practice/student-id';
import { WorkLinks } from '../../../../features/practice/work-links';
import { Readiness } from '../../../../features/readiness/readiness';
import { isLocale } from '../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => examMessages(locale).heading);

export default async function ExamsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <PageTop heading={examMessages(locale).heading} />
      {/* Filled by the exams below while an attempt runs. */}
      <div id="qm-exam-running" />
      {/* Neither needs exams, so both stay while it is in maintenance. */}
      <Readiness locale={locale} />
      <ModuleGate module="exams" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <ExamTemplates locale={locale} />
      </ModuleGate>
      <WorkLinks locale={locale} owner={await studentId()} />
    </>
  );
}
