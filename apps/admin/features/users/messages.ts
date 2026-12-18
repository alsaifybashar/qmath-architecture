import { resolveLocale } from '@qmath/server';
import { headers } from 'next/headers';

const en = {
  searchLabel: 'E-mail or user ID',
  search: 'Search',
  noMatches: 'No matching users.',
  moreMatches: 'More users match. Narrow the search.',
  searchFailed: 'The search failed. Try again in a moment.',
  user: 'User',
  tier: 'Tier',
  status: 'Status',
  locale: 'Language',
  createdAt: 'Created',
  lastActiveAt: 'Last active',
  flags: 'Flags',
  loadFailed: 'Could not load this user.',
  reason: 'Reason (recorded in the audit log)',
  reasonOptional: 'Reason (optional, recorded in the audit log)',
  suspend: 'Suspend and sign out',
  reinstate: 'Reinstate',
  exportData: 'Export user data',
  billing: 'Billing',
  source: 'Source',
  stripeStatus: 'Stripe status',
  complimentaryUntil: 'Complimentary until',
  revokeComplimentary: 'Revoke complimentary premium',
  billingFailed: 'Could not load billing.',
  done: {
    suspend: 'User suspended and signed out.',
    reinstate: 'User reinstated.',
    export: 'Export started.',
    'complimentary/revoke': 'Complimentary premium revoked.',
  } as Record<string, string>,
  auditRef: 'Audit reference (search the audit log by correlation ID):',
  errors: {
    STEP_UP_REQUIRED: 'This action needs a fresh authenticator check. Sign out and in again, then retry.',
    VALIDATION_FAILED: 'A reason is required (at most 500 characters).',
    CONFLICT: 'The account is not in a state that allows this.',
    NOT_FOUND: 'This user does not exist.',
  } as Record<string, string>,
  failed: 'The action failed.',
  back: 'Back to search',
};

export type UserMessages = typeof en;

const sv: UserMessages = {
  searchLabel: 'E-post eller användar-ID',
  search: 'Sök',
  noMatches: 'Inga matchande användare.',
  moreMatches: 'Fler användare matchar. Begränsa sökningen.',
  searchFailed: 'Sökningen misslyckades. Försök igen om en stund.',
  user: 'Användare',
  tier: 'Nivå',
  status: 'Status',
  locale: 'Språk',
  createdAt: 'Skapad',
  lastActiveAt: 'Senast aktiv',
  flags: 'Flaggor',
  loadFailed: 'Användaren gick inte att läsa in.',
  reason: 'Anledning (sparas i granskningsloggen)',
  reasonOptional: 'Anledning (valfri, sparas i granskningsloggen)',
  suspend: 'Stäng av och logga ut',
  reinstate: 'Återaktivera',
  exportData: 'Exportera användardata',
  billing: 'Betalning',
  source: 'Källa',
  stripeStatus: 'Stripe-status',
  complimentaryUntil: 'Gratis premium till',
  revokeComplimentary: 'Återkalla gratis premium',
  billingFailed: 'Betalningsuppgifterna gick inte att läsa in.',
  done: {
    suspend: 'Användaren är avstängd och utloggad.',
    reinstate: 'Användaren är återaktiverad.',
    export: 'Exporten har startat.',
    'complimentary/revoke': 'Gratis premium är återkallad.',
  },
  auditRef: 'Granskningsreferens (sök i granskningsloggen på korrelations-ID):',
  errors: {
    STEP_UP_REQUIRED: 'Åtgärden kräver en ny kontroll med autentiseringsappen. Logga ut och in igen och försök sedan.',
    VALIDATION_FAILED: 'En anledning krävs (högst 500 tecken).',
    CONFLICT: 'Kontot är inte i ett läge som tillåter detta.',
    NOT_FOUND: 'Användaren finns inte.',
  },
  failed: 'Åtgärden misslyckades.',
  back: 'Tillbaka till sökningen',
};

export async function userMessages(): Promise<UserMessages> {
  return resolveLocale((await headers()).get('accept-language')) === 'sv' ? sv : en;
}

/** The `?done=` / `?error=` an action redirects back with, as text. Unknown codes fall back to a generic failure. */
export function outcome(m: UserMessages, q: { done?: string; error?: string }): { text: string; error: boolean } | undefined {
  if (q.error !== undefined) return { text: m.errors[q.error] ?? m.failed, error: true };
  if (q.done !== undefined && m.done[q.done] !== undefined) return { text: m.done[q.done] as string, error: false };
  return undefined;
}
