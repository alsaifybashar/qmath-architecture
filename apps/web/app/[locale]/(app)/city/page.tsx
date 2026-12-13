import { notFound } from 'next/navigation';
import '../../../../features/city/city.css';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { shellMessages } from '../../../../components/shell/messages';
import { CityView } from '../../../../features/city/city-view';
import { cityMessages } from '../../../../features/city/messages';
import { isLocale } from '../../../../i18n/config';

export default async function CityPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <h1>{cityMessages(locale).heading}</h1>
      <ModuleGate module="gamification" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <CityView locale={locale} />
      </ModuleGate>
    </>
  );
}
