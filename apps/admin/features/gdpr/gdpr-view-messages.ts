import { resolveLocale } from '@qmath/server';
import { headers } from 'next/headers';

const en = {
  tableCaption: 'GDPR requests, overdue first',
  type: 'Type',
  user: 'User',
  state: 'State',
  deadline: 'Answer by',
  requested: 'Requested',
  handle: 'Handle',
  states: { open: 'Open', progress: 'In progress', done: 'Done', cancelled: 'Cancelled', overdue: 'Overdue', stuck: 'Stuck' } as Record<string, string>,
  overdueAlert: '{n} request(s) are past their deadline. Handle them first.',
  deadlineNote: 'The deadline is one month after the request. Only the page shown is sorted.',
  newLead: 'Start an erasure or an export for one user. Each needs a fresh authenticator code.',
  empty: 'No requests. When a user asks for erasure or an export, it shows here.',
  details: 'Handle requests',
  consequenceErase: 'Erasure removes the user’s data in every module. You can cancel during the 7-day grace period; after it the erasure cannot be undone. A second admin must approve it; while there is only one active admin, you may approve it after 24 hours.',
  consequenceExport: 'An export collects the user’s data. The request is recorded in the audit log.',
  approveWhy: 'Starts the 7-day grace period; the erasure then runs.',
  cancelWhy: 'Stops the erasure. Nothing is deleted.',
  redriveWhy: 'Sends the erasure again to the modules that failed.',
};

export type GdprViewMessages = typeof en;

const sv: GdprViewMessages = {
  tableCaption: 'GDPR-ärenden, försenade först',
  type: 'Typ',
  user: 'Användare',
  state: 'Läge',
  deadline: 'Svar senast',
  requested: 'Begärd',
  handle: 'Hantera',
  states: { open: 'Öppen', progress: 'Pågår', done: 'Klar', cancelled: 'Avbruten', overdue: 'Försenad', stuck: 'Fastnat' },
  overdueAlert: '{n} ärende(n) har passerat sin tidsfrist. Hantera dem först.',
  deadlineNote: 'Tidsfristen är en månad efter begäran. Bara den visade sidan är sorterad.',
  newLead: 'Starta en radering eller en export för en användare. Varje åtgärd kräver en ny kod från autentiseringsappen.',
  empty: 'Inga ärenden. När en användare ber om radering eller export visas det här.',
  details: 'Hantera ärenden',
  consequenceErase: 'Radering tar bort användarens data i varje modul. Du kan avbryta under ångerperioden på 7 dagar; efteråt kan raderingen inte ångras. En andra admin måste godkänna den; så länge det bara finns en aktiv admin får du godkänna den efter 24 timmar.',
  consequenceExport: 'En export samlar användarens data. Begäran sparas i granskningsloggen.',
  approveWhy: 'Startar ångerperioden på 7 dagar; sedan körs raderingen.',
  cancelWhy: 'Stoppar raderingen. Inget tas bort.',
  redriveWhy: 'Skickar raderingen igen till de moduler som misslyckades.',
};

export const gdprView = { en, sv };

export async function gdprViewMessages(): Promise<GdprViewMessages> {
  return resolveLocale((await headers()).get('accept-language')) === 'sv' ? sv : en;
}
