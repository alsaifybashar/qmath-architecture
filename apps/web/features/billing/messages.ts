import type { Locale } from '../../i18n/config';

export interface BillingMessages {
  pricingHeading: string;
  pricingLead: string;
  perMonth: string;
  perYear: string;
  upgrade: string;
  noPlans: string;
  billingHeading: string;
  plan: string;
  free: string;
  premium: string;
  renews: string;
  ends: string;
  manage: string;
  seePlans: string;
  overdue: string;
  nothingToManage: string;
  loading: string;
  redirecting: string;
  signInFirst: string;
  signIn: string;
  alreadySubscribed: string;
  unavailable: string;
  failed: string;
}

const MESSAGES: Record<Locale, BillingMessages> = {
  en: {
    pricingHeading: 'Plans',
    pricingLead: 'Payment happens on Stripe’s secure page. Formla never sees your card details.',
    perMonth: 'per month',
    perYear: 'per year',
    upgrade: 'Upgrade',
    noPlans: 'No plans are on sale right now.',
    billingHeading: 'Subscription',
    plan: 'Plan',
    free: 'Free',
    premium: 'Premium',
    renews: 'Renews on',
    ends: 'Ends on',
    manage: 'Manage subscription',
    seePlans: 'See plans',
    overdue: 'The last payment did not go through. You can change your card on Stripe’s page, under “Manage subscription”.',
    nothingToManage: 'There is nothing to manage. You can start a new subscription under “See plans”.',
    loading: 'Loading…',
    redirecting: 'Taking you to Stripe…',
    signInFirst: 'Sign in to upgrade.',
    signIn: 'Sign in',
    alreadySubscribed: 'You already have a subscription. Change it from your subscription page.',
    unavailable: 'Billing is not available right now. Your plan and everything else keep working.',
    failed: 'That did not work. Try again.',
  },
  sv: {
    pricingHeading: 'Abonnemang',
    pricingLead: 'Betalningen sker på Stripes säkra sida. Formla ser aldrig dina kortuppgifter.',
    perMonth: 'per månad',
    perYear: 'per år',
    upgrade: 'Uppgradera',
    noPlans: 'Inga abonnemang säljs just nu.',
    billingHeading: 'Prenumeration',
    plan: 'Abonnemang',
    free: 'Gratis',
    premium: 'Premium',
    renews: 'Förnyas den',
    ends: 'Upphör den',
    manage: 'Hantera prenumeration',
    seePlans: 'Se abonnemang',
    overdue: 'Den senaste betalningen gick inte igenom. Du kan byta kort på Stripes sida, under ”Hantera prenumeration”.',
    nothingToManage: 'Det finns inget att hantera. Du kan starta en ny prenumeration under ”Se abonnemang”.',
    loading: 'Laddar…',
    redirecting: 'Skickar dig till Stripe…',
    signInFirst: 'Logga in för att uppgradera.',
    signIn: 'Logga in',
    alreadySubscribed: 'Du har redan en prenumeration. Ändra den på din prenumerationssida.',
    unavailable: 'Betalningar är inte tillgängliga just nu. Ditt abonnemang och allt annat fungerar som vanligt.',
    failed: 'Det gick inte. Försök igen.',
  },
};

export function billingMessages(locale: Locale): BillingMessages {
  return MESSAGES[locale];
}
