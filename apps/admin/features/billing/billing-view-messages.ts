import { resolveLocale } from '@qmath/server';
import { headers } from 'next/headers';

const en = {
  lookupTitle: 'Open a user’s billing',
  subscriptionCard: 'Subscription',
  chargesCaption: 'Charges of this user',
  refundState: 'Refund state',
  totalCharged: 'Charged in total',
  totalRefunded: 'Refunded in total',
  stillRefundable: 'Left to refund',
  tiers: { free: 'Free', premium: 'Premium' } as Record<string, string>,
  sources: { stripe: 'Stripe subscription', complimentary: 'Complimentary', none: 'None' } as Record<string, string>,
  refundBadge: { full: 'Fully refunded', part: 'Partly refunded', none: 'Not refunded' },
  refundWhy: 'Sends the money back through Stripe. A refund cannot be taken back. You review it first, then confirm with an authenticator code.',
  cancelWhy: 'Ends the paid subscription. “Now” stops access to premium at once; “at the end of the period” lets the user keep it until then. You review it first, then confirm with a code.',
  sensitive: 'Sensitive action',
  yes: 'Yes',
  no: 'No',
};

export type BillingViewMessages = typeof en;

const sv: BillingViewMessages = {
  lookupTitle: 'Öppna en användares fakturering',
  subscriptionCard: 'Prenumeration',
  chargesCaption: 'Användarens debiteringar',
  refundState: 'Återbetalning',
  totalCharged: 'Debiterat totalt',
  totalRefunded: 'Återbetalt totalt',
  stillRefundable: 'Kvar att återbetala',
  tiers: { free: 'Gratis', premium: 'Premium' },
  sources: { stripe: 'Stripe-prenumeration', complimentary: 'Gratis period', none: 'Ingen' },
  refundBadge: { full: 'Helt återbetald', part: 'Delvis återbetald', none: 'Inte återbetald' },
  refundWhy: 'Skickar tillbaka pengarna via Stripe. En återbetalning kan inte tas tillbaka. Du granskar den först och bekräftar sedan med en kod från autentiseringsappen.',
  cancelWhy: 'Avslutar den betalda prenumerationen. ”Nu” stoppar premium direkt; ”när perioden slutar” låter användaren behålla den till dess. Du granskar först och bekräftar sedan med en kod.',
  sensitive: 'Känslig åtgärd',
  yes: 'Ja',
  no: 'Nej',
};

export const billingView = { en, sv };

export async function billingViewMessages(): Promise<BillingViewMessages> {
  return resolveLocale((await headers()).get('accept-language')) === 'sv' ? sv : en;
}
