import { notFound } from 'next/navigation';
import '../../../features/billing/billing.css';
import { billingMessages } from '../../../features/billing/messages';
import { PricingView } from '../../../features/billing/views';
import { isLocale } from '../../../i18n/config';

export default async function PricingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <>
      <h1>{billingMessages(locale).pricingHeading}</h1>
      <PricingView locale={locale} />
    </>
  );
}
