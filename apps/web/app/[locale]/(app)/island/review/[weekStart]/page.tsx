import { notFound } from 'next/navigation';
import '../../../../../../features/island/island.css';
import '../../../../../../features/island/archive/archive.css';
import { ModuleGate } from '../../../../../../components/shell/module-gate';
import { pageMetadata } from '../../../../../../components/shell/page-metadata';
import { shellMessages } from '../../../../../../components/shell/messages';
import { ReviewPage } from '../../../../../../features/island/archive/review-page';
import { archiveMessages } from '../../../../../../features/island/archive/messages';
import { isLocale } from '../../../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => archiveMessages(locale).reviewHeading);

export default async function Page({ params }: { params: Promise<{ locale: string; weekStart: string }> }) {
  const { locale, weekStart } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <h1>{archiveMessages(locale).reviewHeading}</h1>
      <ModuleGate module="gamification" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <ReviewPage locale={locale} weekStart={weekStart} />
      </ModuleGate>
    </>
  );
}
