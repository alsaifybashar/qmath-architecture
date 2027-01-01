import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import '../../../../features/dashboard/dashboard.css';
import { shellMessages } from '../../../../components/shell/messages';
import { DashboardView } from '../../../../features/dashboard/dashboard-view';
import { studentId } from '../../../../features/practice/student-id';
import { isLocale } from '../../../../i18n/config';

type Params = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { locale } = await params;
  return isLocale(locale) ? { title: { absolute: `${shellMessages(locale).sections.dashboard} · Formla` } } : {};
}

/** No ModuleGate: each part asks its own module, and the courses need none. */
export default async function DashboardPage({ params }: Params) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <>
      <h1 className="qm-dash-sr">{shellMessages(locale).sections.dashboard}</h1>
      <DashboardView locale={locale} owner={await studentId()} />
    </>
  );
}
