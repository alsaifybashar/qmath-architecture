import { resolveLocale } from '@qmath/server';
import { headers } from 'next/headers';
import type { Level } from './format';

const en = {
  loadFailed: 'Could not load this view. Try again in a moment.',
  stepUp: 'This change needs a fresh authenticator check. Sign out and in again, then retry.',
  saved: 'Saved. Modules pick up the change within 30 seconds.',
  failed: 'The change was not saved.',
  invalid: 'Check the values and try again.',
  readOnly: 'Only admin-super can change this.',
  on: 'On',
  off: 'Off',
  turnOn: 'Turn on',
  turnOff: 'Turn off',
  flag: 'Flag',
  state: 'State',
  updated: 'Updated',
  noFlags: 'No feature flags yet.',
  module: 'Module',
  until: 'Until (UTC, optional)',
  messageEn: 'Message (English)',
  messageSv: 'Message (Swedish)',
  save: 'Save',
  alarm: 'Alarm',
  p95: 'p95',
  errors5xx: '5xx',
  dlq: 'DLQ depth',
  breaker: 'Breaker',
  availability: 'Availability this month',
  generatedAt: 'Cached values from',
  notReported: 'not reported',
  totalMonth: 'Spend this month',
  aiSpend: 'AI spend against cap',
  of: 'of',
  byService: 'By service',
  byModule: 'By module',
  byAccount: 'By account',
  noCosts: 'No cost snapshot yet.',
  snapshotAt: 'Snapshot from',
  amount: 'Month to date',
  levels: { good: 'OK', warning: 'Warning', critical: 'Critical', unknown: 'Unknown' } as Record<Level, string>,
};

export type OpsMessages = typeof en;

const sv: OpsMessages = {
  loadFailed: 'Vyn gick inte att läsa in. Försök igen om en stund.',
  stepUp: 'Ändringen kräver en ny kontroll med autentiseringsappen. Logga ut och in igen och försök sedan.',
  saved: 'Sparat. Modulerna läser in ändringen inom 30 sekunder.',
  failed: 'Ändringen sparades inte.',
  invalid: 'Kontrollera värdena och försök igen.',
  readOnly: 'Bara admin-super kan ändra detta.',
  on: 'På',
  off: 'Av',
  turnOn: 'Slå på',
  turnOff: 'Slå av',
  flag: 'Flagga',
  state: 'Läge',
  updated: 'Uppdaterad',
  noFlags: 'Inga funktionsflaggor än.',
  module: 'Modul',
  until: 'Till (UTC, valfritt)',
  messageEn: 'Meddelande (engelska)',
  messageSv: 'Meddelande (svenska)',
  save: 'Spara',
  alarm: 'Larm',
  p95: 'p95',
  errors5xx: '5xx',
  dlq: 'DLQ-djup',
  breaker: 'Brytare',
  availability: 'Tillgänglighet denna månad',
  generatedAt: 'Cachade värden från',
  notReported: 'inte rapporterat',
  totalMonth: 'Kostnad denna månad',
  aiSpend: 'AI-kostnad mot tak',
  of: 'av',
  byService: 'Per tjänst',
  byModule: 'Per modul',
  byAccount: 'Per konto',
  noCosts: 'Ingen kostnadsbild än.',
  snapshotAt: 'Ögonblicksbild från',
  amount: 'Hittills i månaden',
  levels: { good: 'OK', warning: 'Varning', critical: 'Kritisk', unknown: 'Okänd' },
};

export async function opsMessages(): Promise<OpsMessages> {
  return resolveLocale((await headers()).get('accept-language')) === 'sv' ? sv : en;
}

/** The `?result=` an action redirects back with, as a message and whether it is an error. */
export function resultMessage(m: OpsMessages, result: string | undefined): { text: string; error: boolean } | undefined {
  if (result === undefined) return undefined;
  if (result === 'saved') return { text: m.saved, error: false };
  if (result === 'STEP_UP_REQUIRED') return { text: m.stepUp, error: true };
  if (result === 'VALIDATION_FAILED') return { text: m.invalid, error: true };
  return { text: m.failed, error: true };
}
