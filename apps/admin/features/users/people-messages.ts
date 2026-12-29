import { resolveLocale } from '@qmath/server';
import { headers } from 'next/headers';

const en = {
  searchTitle: 'Find a user',
  searchHint: 'Enter an e-mail address or a user ID. The search is not kept in the address bar or the browser history.',
  idle: 'No search yet. Results appear here.',
  noMatchesHelp: 'Check the spelling, or search by the 26-character user ID.',
  resultsCaption: 'Matching users',
  resultCount: '{n} found',
  open: 'Open',
  states: { active: 'Active', suspended: 'Suspended', erasure_pending: 'Erasure pending', deleted: 'Deleted' } as Record<string, string>,
  tiers: { free: 'Free', premium: 'Premium' } as Record<string, string>,
  sources: { stripe: 'Stripe subscription', complimentary: 'Complimentary', none: 'None' } as Record<string, string>,
  accountCard: 'Account',
  accessCard: 'Access',
  billingCard: 'Billing and entitlement',
  gdprCard: 'Privacy requests',
  gdprText: 'Erasure and export requests for this user are handled under GDPR requests.',
  openGdpr: 'Open GDPR requests',
  openBilling: 'Open billing and refunds',
  noFlags: 'None',
  noBilling: 'Billing is only visible to admin-finance.',
  sensitive: 'Sensitive actions',
  suspendWhy: 'Signs the user out at once. They cannot sign in again until you reinstate the account.',
  reinstateWhy: 'Lets the user sign in again.',
  exportWhy: 'Starts a data export for this user. The request is recorded in the audit log.',
  revokeWhy: 'Ends the complimentary premium period now.',
};

export type PeopleMessages = typeof en;

const sv: PeopleMessages = {
  searchTitle: 'Hitta en användare',
  searchHint: 'Ange en e-postadress eller ett användar-ID. Sökningen sparas inte i adressfältet eller webbläsarens historik.',
  idle: 'Ingen sökning ännu. Resultatet visas här.',
  noMatchesHelp: 'Kontrollera stavningen, eller sök på användar-ID:t med 26 tecken.',
  resultsCaption: 'Matchande användare',
  resultCount: '{n} träffar',
  open: 'Öppna',
  states: { active: 'Aktiv', suspended: 'Avstängd', erasure_pending: 'Radering väntar', deleted: 'Raderad' },
  tiers: { free: 'Gratis', premium: 'Premium' },
  sources: { stripe: 'Stripe-prenumeration', complimentary: 'Gratis period', none: 'Ingen' },
  accountCard: 'Konto',
  accessCard: 'Åtkomst',
  billingCard: 'Betalning och behörighet',
  gdprCard: 'Dataskyddsärenden',
  gdprText: 'Raderings- och exportärenden för den här användaren hanteras under GDPR-ärenden.',
  openGdpr: 'Öppna GDPR-ärenden',
  openBilling: 'Öppna fakturering och återbetalningar',
  noFlags: 'Inga',
  noBilling: 'Betalningar visas bara för admin-finance.',
  sensitive: 'Känsliga åtgärder',
  suspendWhy: 'Loggar ut användaren direkt. Hen kan inte logga in igen förrän du återaktiverar kontot.',
  reinstateWhy: 'Låter användaren logga in igen.',
  exportWhy: 'Startar en export av användarens data. Begäran sparas i granskningsloggen.',
  revokeWhy: 'Avslutar den gratis premiumperioden nu.',
};

export const peopleView = { en, sv };

export async function peopleMessages(): Promise<PeopleMessages> {
  return resolveLocale((await headers()).get('accept-language')) === 'sv' ? sv : en;
}
