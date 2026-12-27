import { notFound } from 'next/navigation';
import '../../../../features/island/island.css';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { shellMessages } from '../../../../components/shell/messages';
import { IslandPage } from '../../../../features/island/island-page';
import { islandMessages } from '../../../../features/island/messages';
import { isLocale } from '../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => islandMessages(locale).heading);

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <h1>{islandMessages(locale).heading}</h1>
      <ModuleGate module="gamification" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <IslandPage locale={locale} />
      </ModuleGate>
    </>
  );
}
