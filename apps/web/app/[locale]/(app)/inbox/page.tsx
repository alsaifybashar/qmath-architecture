import { notFound } from 'next/navigation';
import '../../../../features/inbox/inbox.css';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { shellMessages } from '../../../../components/shell/messages';
import { InboxView } from '../../../../features/inbox/inbox-view';
import { inboxMessages } from '../../../../features/inbox/messages';
import { isLocale } from '../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => inboxMessages(locale).heading);

export default async function InboxPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <h1 id="qm-inbox" tabIndex={-1}>{inboxMessages(locale).heading}</h1>
      <ModuleGate module="notifications" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <InboxView locale={locale} />
      </ModuleGate>
    </>
  );
}
