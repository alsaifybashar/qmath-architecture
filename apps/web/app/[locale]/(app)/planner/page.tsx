import { notFound } from 'next/navigation';
import '../../../../features/planner/planner.css';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { PageTop } from '../../../../components/shell/page-top';
import { shellMessages } from '../../../../components/shell/messages';
import { PlannerView } from '../../../../features/planner/planner-view';
import { isLocale } from '../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => shellMessages(locale).sections.planner);

export default async function PlannerPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody, sections } = shellMessages(locale);
  return (
    <>
      <PageTop heading={sections.planner} />
      <ModuleGate module="planner" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <PlannerView locale={locale} />
      </ModuleGate>
    </>
  );
}
