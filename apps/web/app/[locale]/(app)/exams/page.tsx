import { notFound } from 'next/navigation';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { shellMessages } from '../../../../components/shell/messages';
import { examMessages } from '../../../../features/exams/messages';
import { ExamTemplates } from '../../../../features/exams/templates';
import { isLocale } from '../../../../i18n/config';

export default async function ExamsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <h1>{examMessages(locale).heading}</h1>
      <ModuleGate module="exams" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <ExamTemplates locale={locale} />
      </ModuleGate>
    </>
  );
}
