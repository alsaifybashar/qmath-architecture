import { notFound } from 'next/navigation';
import '../../../../features/dashboard/dashboard.css';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { shellMessages } from '../../../../components/shell/messages';
import { DashboardView } from '../../../../features/dashboard/dashboard-view';
import { dashboardMessages } from '../../../../features/dashboard/messages';
import { isLocale } from '../../../../i18n/config';

export default async function DashboardPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <h1>{dashboardMessages(locale).heading}</h1>
      <ModuleGate module="adaptive" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <DashboardView locale={locale} />
      </ModuleGate>
    </>
  );
}
