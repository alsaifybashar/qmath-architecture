import { resolveLocale } from '@qmath/server';
import { headers } from 'next/headers';

const en = {
  newRequest: 'New request',
  userId: 'User ID',
  reason: 'Reason (recorded in the audit log)',
  code: 'Authenticator code',
  codeHint: 'Each action needs a fresh 6-digit code from your authenticator app.',
  requestErasure: 'Request erasure',
  requestExport: 'Export user data',
  requests: 'Requests',
  none: 'No open or recent requests.',
  loadFailed: 'Could not load the requests. Try again in a moment.',
  nextPage: 'Older requests',
  firstPage: 'Newest requests',
  kind: { erasure: 'Erasure', export: 'Export' } as Record<string, string>,
  status: 'Status',
  statuses: {
    PENDING_APPROVAL: 'Waiting for a second admin',
    GRACE: 'In the 7-day grace period',
    EXECUTING: 'Erasing in each module',
    COMPLETED: 'Completed',
    CANCELLED: 'Cancelled',
    STUCK: 'Stuck',
  } as Record<string, string>,
  requestedAt: 'Requested',
  executeAt: 'Erasure runs',
  stuck: 'Stuck: a module has not finished in time.',
  modules: 'Per-module status',
  moduleStatuses: { PENDING: 'Pending', DONE: 'Done', FAILED: 'Failed' } as Record<string, string>,
  noModules: 'No module has started yet.',
  twoPerson: 'Two-person rule: another admin-super must approve. While there is only one active admin, the requester may approve 24 hours after the request.',
  approve: 'Approve erasure',
  cancel: 'Cancel erasure',
  redrive: 'Re-send to failed modules',
  done: {
    erase: 'Erasure requested. It waits for a second admin to approve it.',
    export: 'Export started.',
    approve: 'Erasure approved. The 7-day grace period has started.',
    cancel: 'Erasure cancelled.',
    redrive: 'Re-send started.',
  } as Record<string, string>,
  auditRef: 'Audit reference (search the audit log by correlation ID):',
  errors: {
    CODE_REJECTED: 'That authenticator code did not work. Nothing was changed. Try the current code.',
    STEP_UP_REQUIRED: 'This action needs a fresh authenticator check. Enter the current code and try again.',
    FORBIDDEN: 'Not allowed. Only an admin-super can approve, and not their own request unless they are the only active admin and 24 hours have passed.',
    VALIDATION_FAILED: 'Check the user ID and give a reason (at most 500 characters).',
    CONFLICT: 'The request is not in a state that allows this (already open, cancelled or decided).',
    NOT_FOUND: 'This user or request does not exist.',
  } as Record<string, string>,
  failed: 'The action failed.',
};

export type GdprMessages = typeof en;

const sv: GdprMessages = {
  newRequest: 'Nytt ärende',
  userId: 'Användar-ID',
  reason: 'Anledning (sparas i granskningsloggen)',
  code: 'Kod från autentiseringsappen',
  codeHint: 'Varje åtgärd kräver en ny 6-siffrig kod från din autentiseringsapp.',
  requestErasure: 'Begär radering',
  requestExport: 'Exportera användardata',
  requests: 'Ärenden',
  none: 'Inga öppna eller nyliga ärenden.',
  loadFailed: 'Ärendena gick inte att läsa in. Försök igen om en stund.',
  nextPage: 'Äldre ärenden',
  firstPage: 'Nyaste ärendena',
  kind: { erasure: 'Radering', export: 'Export' },
  status: 'Status',
  statuses: {
    PENDING_APPROVAL: 'Väntar på en andra admin',
    GRACE: 'I den 7 dagar långa ångerperioden',
    EXECUTING: 'Raderas i varje modul',
    COMPLETED: 'Klar',
    CANCELLED: 'Avbruten',
    STUCK: 'Fastnat',
  },
  requestedAt: 'Begärd',
  executeAt: 'Radering sker',
  stuck: 'Fastnat: en modul har inte blivit klar i tid.',
  modules: 'Status per modul',
  moduleStatuses: { PENDING: 'Väntar', DONE: 'Klar', FAILED: 'Misslyckad' },
  noModules: 'Ingen modul har börjat än.',
  twoPerson: 'Tvåpersonsregeln: en annan admin-super måste godkänna. Så länge det bara finns en aktiv admin får den som begärde raderingen godkänna den 24 timmar efter begäran.',
  approve: 'Godkänn radering',
  cancel: 'Avbryt radering',
  redrive: 'Skicka om till misslyckade moduler',
  done: {
    erase: 'Radering begärd. Den väntar på att en andra admin godkänner den.',
    export: 'Exporten har startat.',
    approve: 'Raderingen är godkänd. Ångerperioden på 7 dagar har börjat.',
    cancel: 'Raderingen är avbruten.',
    redrive: 'Omsändningen har startat.',
  },
  auditRef: 'Granskningsreferens (sök i granskningsloggen på korrelations-ID):',
  errors: {
    CODE_REJECTED: 'Koden från autentiseringsappen fungerade inte. Inget ändrades. Försök med den aktuella koden.',
    STEP_UP_REQUIRED: 'Åtgärden kräver en ny kontroll med autentiseringsappen. Ange den aktuella koden och försök igen.',
    FORBIDDEN: 'Inte tillåtet. Bara en admin-super kan godkänna, och inte sin egen begäran om hen inte är den enda aktiva admin och 24 timmar har gått.',
    VALIDATION_FAILED: 'Kontrollera användar-ID:t och ange en anledning (högst 500 tecken).',
    CONFLICT: 'Ärendet är inte i ett läge som tillåter detta (redan öppet, avbrutet eller beslutat).',
    NOT_FOUND: 'Användaren eller ärendet finns inte.',
  },
  failed: 'Åtgärden misslyckades.',
};

export async function gdprMessages(): Promise<GdprMessages> {
  return resolveLocale((await headers()).get('accept-language')) === 'sv' ? sv : en;
}

/** The `?done=` / `?error=` an action redirects back with, as text. Unknown codes fall back to a generic failure. */
export function outcome(m: GdprMessages, q: { done?: string; error?: string }): { text: string; error: boolean } | undefined {
  if (q.error !== undefined) return { text: Object.hasOwn(m.errors, q.error) ? (m.errors[q.error] as string) : m.failed, error: true };
  if (q.done !== undefined && Object.hasOwn(m.done, q.done)) return { text: m.done[q.done] as string, error: false };
  return undefined;
}
