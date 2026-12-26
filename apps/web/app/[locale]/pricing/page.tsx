import { notFound } from 'next/navigation';
import '../../../features/billing/billing.css';
import { ModuleGate } from '../../../components/shell/module-gate';
import { pageMetadata } from '../../../components/shell/page-metadata';
import { shellMessages } from '../../../components/shell/messages';
import { ModuleStatusProvider } from '../../../components/shell/module-status';
import { billingMessages } from '../../../features/billing/messages';
import { PricingView } from '../../../features/billing/views';
import { isLocale } from '../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => billingMessages(locale).pricingHeading);

export default async function PricingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <h1>{billingMessages(locale).pricingHeading}</h1>
      <ModuleStatusProvider>
        <ModuleGate module="billing" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
          <PricingView locale={locale} />
        </ModuleGate>
      </ModuleStatusProvider>
    </>
  );
}
