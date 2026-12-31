import { notFound } from 'next/navigation';
import '../../../../features/billing/billing.css';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { PageTop } from '../../../../components/shell/page-top';
import { shellMessages } from '../../../../components/shell/messages';
import { billingMessages } from '../../../../features/billing/messages';
import { BillingView } from '../../../../features/billing/views';
import { isLocale } from '../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => billingMessages(locale).billingHeading);

export default async function BillingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <PageTop heading={billingMessages(locale).billingHeading} />
      <ModuleGate module="billing" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <BillingView locale={locale} />
      </ModuleGate>
    </>
  );
}
