import { resolveLocale } from '@qmath/server';
import { headers } from 'next/headers';
import type { Attention } from './attention';

const en = {
  lead: 'What needs a look now, from the cached health and cost figures.',
  attention: 'Needs attention',
  allClear: 'Nothing needs attention.',
  noAccess: 'Your roles do not cover the health and cost figures, so nothing is listed here.',
  open: 'Open',
  alarm: (module: string) => `${module} has an active alarm.`,
  alarmUnknown: (n: number) => `${n} ${n === 1 ? 'module reports' : 'modules report'} no alarm state, so it cannot be called healthy.`,
  breakerOpen: (module: string) => `The circuit breaker of ${module} is open.`,
  breakerHalf: (module: string) => `The circuit breaker of ${module} is testing again (half open).`,
  dlq: (module: string, n: number) => `${module} has ${n} dead-lettered ${n === 1 ? 'message' : 'messages'}.`,
  spend: (pct: string) => `AI spend is at ${pct} of its monthly cap.`,
  spendNoCap: 'AI is being used but no monthly cap is set.',
  unreadableHealth: 'The health figures could not be read.',
  unreadableCosts: 'The cost figures could not be read.',
  bad: 'Act',
  warn: 'Look',
  figures: 'Key figures',
  availability: 'Availability this month',
  errors: '5xx errors',
  errorsNote: 'Sum over the modules that report it',
  dlqTotal: 'Dead-lettered messages',
  aiSpend: 'AI spend',
  aiSpendNote: (cap: string) => `of ${cap} cap`,
  monthSpend: 'Spend this month',
  notReported: 'Not reported',
  noChange: 'Change since the last period is not recorded yet.',
  legend: 'Green = good change, red = bad change, grey = no real change. Fewer errors is green.',
  modules: 'Modules',
  moduleCaption: 'Module state from the cached health snapshot',
  openHealth: 'Open health',
};

export type OverviewMessages = typeof en;

const sv: OverviewMessages = {
  lead: 'Det som behöver en titt nu, från de cachade hälso- och kostnadsvärdena.',
  attention: 'Behöver åtgärd',
  allClear: 'Inget behöver åtgärd.',
  noAccess: 'Dina roller täcker inte hälso- och kostnadsvärdena, så inget listas här.',
  open: 'Öppna',
  alarm: (module) => `${module} har ett aktivt larm.`,
  alarmUnknown: (n) => `${n} ${n === 1 ? 'modul saknar' : 'moduler saknar'} larmstatus och kan därför inte kallas friska.`,
  breakerOpen: (module) => `Kretsbrytaren för ${module} är öppen.`,
  breakerHalf: (module) => `Kretsbrytaren för ${module} testar igen (halvöppen).`,
  dlq: (module, n) => `${module} har ${n} ${n === 1 ? 'meddelande' : 'meddelanden'} i dödkön.`,
  spend: (pct) => `AI-kostnaden är ${pct} av månadstaket.`,
  spendNoCap: 'AI används men inget månadstak är satt.',
  unreadableHealth: 'Hälsovärdena gick inte att läsa.',
  unreadableCosts: 'Kostnadsvärdena gick inte att läsa.',
  bad: 'Åtgärda',
  warn: 'Titta',
  figures: 'Nyckeltal',
  availability: 'Tillgänglighet denna månad',
  errors: '5xx-fel',
  errorsNote: 'Summa över de moduler som rapporterar',
  dlqTotal: 'Meddelanden i dödkö',
  aiSpend: 'AI-kostnad',
  aiSpendNote: (cap) => `av taket ${cap}`,
  monthSpend: 'Kostnad denna månad',
  notReported: 'Inte rapporterat',
  noChange: 'Förändring sedan förra perioden sparas inte än.',
  legend: 'Grönt = bra förändring, rött = dålig förändring, grått = ingen verklig förändring. Färre fel är grönt.',
  modules: 'Moduler',
  moduleCaption: 'Modulernas läge från den cachade hälsobilden',
  openHealth: 'Öppna hälsa',
};

export async function overviewMessages(): Promise<OverviewMessages> {
  return resolveLocale((await headers()).get('accept-language')) === 'sv' ? sv : en;
}

export function attentionText(m: OverviewMessages, a: Attention, pct: (r: number) => string): string {
  const mod = a.module ?? '';
  switch (a.kind) {
    case 'alarm': return m.alarm(mod);
    case 'breaker': return a.state === 'open' ? m.breakerOpen(mod) : m.breakerHalf(mod);
    case 'dlq': return m.dlq(mod, a.value ?? 0);
    case 'alarmUnknown': return m.alarmUnknown(a.value ?? 0);
    case 'spend': return m.spend(pct(a.ratio ?? 0));
    case 'spendNoCap': return m.spendNoCap;
    case 'unreadable': return a.section === 'health' ? m.unreadableHealth : m.unreadableCosts;
  }
}
