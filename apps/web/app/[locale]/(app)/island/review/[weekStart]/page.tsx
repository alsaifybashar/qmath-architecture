import { notFound } from 'next/navigation';
import '../../../../../../features/island/island.css';
import '../../../../../../features/island/progress/progress.css';
import '../../../../../../features/island/archive/archive.css';
import { ModuleGate } from '../../../../../../components/shell/module-gate';
import { pageMetadata } from '../../../../../../components/shell/page-metadata';
import { PageTop } from '../../../../../../components/shell/page-top';
import { shellMessages } from '../../../../../../components/shell/messages';
import { ReviewPage } from '../../../../../../features/island/archive/review-page';
import { archiveMessages } from '../../../../../../features/island/archive/messages';
import { progressMessages } from '../../../../../../features/island/progress/messages';
import { isLocale } from '../../../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => archiveMessages(locale).reviewHeading);

export default async function Page({ params }: { params: Promise<{ locale: string; weekStart: string }> }) {
  const { locale, weekStart } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <PageTop heading={archiveMessages(locale).reviewHeading} back={{ href: `/${locale}/island`, label: progressMessages(locale).back }} />
      <ModuleGate module="gamification" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <ReviewPage locale={locale} weekStart={weekStart} />
      </ModuleGate>
    </>
  );
}
