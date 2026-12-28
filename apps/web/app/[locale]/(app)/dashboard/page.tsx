import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import '../../../../features/dashboard/dashboard.css';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { shellMessages } from '../../../../components/shell/messages';
import { DashboardView, MaintenanceNextStep, TidyDevice } from '../../../../features/dashboard/dashboard-view';
import { studentId } from '../../../../features/practice/student-id';
import { isLocale } from '../../../../i18n/config';

type Params = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { locale } = await params;
  return isLocale(locale) ? { title: { absolute: `${shellMessages(locale).sections.dashboard} · Formla` } } : {};
}

export default async function DashboardPage({ params }: Params) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody, sections } = shellMessages(locale);
  const owner = await studentId();
  return (
    <>
      <TidyDevice owner={owner} />
      <h1 className="qm-dash-sr">{sections.dashboard}</h1>
      <ModuleGate module="adaptive" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <DashboardView locale={locale} owner={owner} />
      </ModuleGate>
      <MaintenanceNextStep locale={locale} />
    </>
  );
}
