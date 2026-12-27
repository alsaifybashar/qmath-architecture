import type { EventData } from '@qmath/contracts/events';
import type { NotificationKind } from '../events/handlers.js';

export type Locale = 'en' | 'sv';
export type Bilingual = Record<Locale, string>;

/** The detail-types the dispatcher renders: those the consumer hands to `Notify` (events/handlers.ts). */
export type NotifiedType =
  | 'user.created'
  | 'user.suspended'
  | 'user.deletion.requested'
  | 'user.deletion.cancelled'
  | 'user.export.ready'
  | 'user.inactivity.warned'
  | 'planner.reminder.due'
  | 'study.streak.at-risk'
  | 'exam.graded'
  | 'achievement.unlocked'
  | 'city.level.changed'
  | 'recommendation.updated'
  | 'ai.quota.exceeded'
  | 'ai.spend.threshold.crossed'
  | 'subscription.changed'
  | 'payment.failed'
  | 'refund.issued';

export interface Message {
  title: Bilingual;
  body: Bilingual;
  /** The inbox kind, or null for a message that is email only. */
  inbox: NotificationKind | null;
  link?: string;
  email: boolean;
  /** Notify once per key and user; defaults to the event ID. */
  dedupeKey?: string;
}

const both = (s: string): Bilingual => ({ en: s, sv: s });

const date = (iso: string, locale: Locale) =>
  new Date(iso).toLocaleString(locale === 'sv' ? 'sv-SE' : 'en-GB', {
    timeZone: 'Europe/Stockholm',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const stockholmDay = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
const dates = (iso: string): Bilingual => ({ en: date(iso, 'en'), sv: date(iso, 'sv') });

type Templates = { [K in NotifiedType]: (data: EventData<K>, meta: { occurredAt: string }) => Message };

/** Bilingual templates per detail-type (README §5.8). Text comes from event IDs and numbers, never from profile data. */
export const templates: Templates = {
  'user.created': () => ({
    title: { en: 'Welcome to Formla', sv: 'Välkommen till Formla' },
    body: { en: 'Your account is ready. Start with your first lesson.', sv: 'Ditt konto är klart. Börja med din första lektion.' },
    inbox: 'product',
    link: '/courses',
    email: true,
  }),
  'user.suspended': () => ({
    title: { en: 'Your Formla account is suspended', sv: 'Ditt Formla-konto är avstängt' },
    body: { en: 'Contact support if you think this is a mistake.', sv: 'Kontakta supporten om du tror att det är fel.' },
    inbox: null,
    email: true,
  }),
  'user.deletion.requested': (d) => {
    const at = dates(d.executeAt);
    return {
      title: { en: 'Your Formla account will be deleted', sv: 'Ditt Formla-konto kommer att raderas' },
      body: {
        en: `Your account and your data will be deleted on ${at.en}. Contact support before then to cancel.`,
        sv: `Ditt konto och dina data raderas ${at.sv}. Kontakta supporten innan dess för att avbryta.`,
      },
      inbox: null,
      email: true,
    };
  },
  // Says nothing about signing in: a suspended account stays banned after a cancelled erasure.
  'user.deletion.cancelled': () => ({
    title: { en: 'Your Formla account will not be deleted', sv: 'Ditt Formla-konto raderas inte' },
    body: {
      en: 'The deletion of your account is cancelled. Your account and your data stay.',
      sv: 'Raderingen av ditt konto är avbruten. Ditt konto och dina data finns kvar.',
    },
    inbox: null,
    email: true,
  }),
  // No data and no link in the email (README §11.4): the student downloads in the app.
  'user.export.ready': () => ({
    title: { en: 'Your data export is ready', sv: 'Din dataexport är klar' },
    body: {
      en: 'Sign in to Formla to download it. It is available for 7 days.',
      sv: 'Logga in på Formla för att ladda ner den. Den finns kvar i 7 dagar.',
    },
    inbox: 'product',
    email: true,
  }),
  // Says what happens and how to stop it, with no data about the student. Any sign-in or activity cancels the plan.
  'user.inactivity.warned': (d) => {
    const at = dates(d.erasureStartsAt);
    return {
      title: { en: 'Sign in to keep your Formla account', sv: 'Logga in för att behålla ditt Formla-konto' },
      body: {
        en: `You have not used Formla for 24 months. If you do not sign in before ${at.en}, we start deleting your account and your data.`,
        sv: `Du har inte använt Formla på 24 månader. Om du inte loggar in före ${at.sv} börjar vi radera ditt konto och dina data.`,
      },
      inbox: 'product',
      link: '/courses',
      email: true,
    };
  },
  'planner.reminder.due': (d) => {
    const at = dates(d.dueAt);
    const digest = d.kind === 'digest';
    return {
      title: digest ? { en: 'Your plan for today', sv: 'Din plan för i dag' } : { en: `Reminder: ${d.title}`, sv: `Påminnelse: ${d.title}` },
      body: { en: `${d.title}, ${at.en}`, sv: `${d.title}, ${at.sv}` },
      inbox: d.channels.includes('inapp') ? (digest ? 'digest' : 'reminders') : null,
      link: '/planner',
      email: d.channels.includes('email'),
      // The daily digest's reminderId is `digest:<date>`, so a second run of the job the same day notifies nobody.
      dedupeKey: `planner.reminder:${d.reminderId}`,
    };
  },
  // One nudge per Stockholm day, however often the streak-at-risk job runs.
  'study.streak.at-risk': (d, meta) => ({
    title: { en: 'Keep your streak going', sv: 'Håll liv i din svit' },
    body: {
      en: `Your streak: ${d.currentDays} ${d.currentDays === 1 ? 'study day' : 'study days'}. Study today to keep it.`,
      sv: `Din svit: ${d.currentDays} ${d.currentDays === 1 ? 'studiedag' : 'studiedagar'}. Plugga i dag för att behålla den.`,
    },
    inbox: 'reminders',
    link: '/planner',
    email: true,
    dedupeKey: `streak-at-risk:${stockholmDay(meta.occurredAt)}`,
  }),
  // A regrade sends exam.graded again for the same attempt (ADR-0045): notify once per attempt.
  'exam.graded': (d) => ({
    title: { en: 'Your exam result is ready', sv: 'Ditt tentamensresultat är klart' },
    body: { en: `You scored ${d.score} of ${d.maxScore}.`, sv: `Du fick ${d.score} av ${d.maxScore} poäng.` },
    inbox: 'examResults',
    link: `/exams/${d.attemptId}/result`,
    email: true,
    dedupeKey: `exam.graded:${d.attemptId}`,
  }),
  'achievement.unlocked': (d) => ({
    title: { en: 'Achievement unlocked', sv: 'Ny prestation' },
    body: { en: `You earned ${d.pointsAwarded} points.`, sv: `Du fick ${d.pointsAwarded} poäng.` },
    inbox: 'achievements',
    link: '/island/progress',
    email: false,
  }),
  // The subscription lets through only the highest level of the island of this week (ADR-0059).
  'city.level.changed': (d) => ({
    title: { en: 'Your island is complete', sv: 'Din ö är färdigbyggd' },
    body: { en: `It reached level ${d.level}, the highest level.`, sv: `Den har nått nivå ${d.level}, den högsta nivån.` },
    inbox: 'achievements',
    link: '/island',
    email: false,
  }),
  // Rate-limited in-app nudge (events.md §4): one per Stockholm day.
  'recommendation.updated': (_d, meta) => ({
    title: { en: 'A new suggestion for you', sv: 'Ett nytt förslag till dig' },
    body: { en: 'Open Formla to see what to study next.', sv: 'Öppna Formla och se vad du kan plugga härnäst.' },
    inbox: 'digest',
    link: '/dashboard',
    email: false,
    dedupeKey: `recommendation:${stockholmDay(meta.occurredAt)}`,
  }),
  'ai.quota.exceeded': (d) => {
    const at = dates(d.resetsAt);
    return {
      title: { en: 'Tutor limit reached', sv: 'Gränsen för handledaren är nådd' },
      body: { en: `You can ask the tutor again from ${at.en}.`, sv: `Du kan fråga handledaren igen från ${at.sv}.` },
      inbox: 'product',
      email: false,
    };
  },
  // Goes to the on-call address, not a student.
  'ai.spend.threshold.crossed': (d) => ({
    title: both(`AI spend ${d.thresholdPct}% of the ${d.pool} cap for ${d.month}`),
    body: both(`Spend ${d.spendUsd} USD of a ${d.capUsd} USD cap (pool ${d.pool}, ${d.month}).`),
    inbox: null,
    email: true,
  }),
  'subscription.changed': (d) => ({
    title: { en: 'Your subscription has changed', sv: 'Ditt abonnemang har ändrats' },
    body: {
      en: `Plan: ${d.tier === 'premium' ? 'Premium' : 'Free'}. Status: ${d.status}.`,
      sv: `Abonnemang: ${d.tier === 'premium' ? 'Premium' : 'Gratis'}. Status: ${d.status}.`,
    },
    inbox: 'billing',
    link: '/billing',
    email: true,
  }),
  'payment.failed': () => ({
    title: { en: 'Your payment failed', sv: 'Din betalning misslyckades' },
    body: { en: 'Update your payment method to keep Premium.', sv: 'Uppdatera ditt betalsätt för att behålla Premium.' },
    inbox: 'billing',
    link: '/billing',
    email: true,
  }),
  'refund.issued': (d) => {
    const amount = (d.amountMinor / 100).toFixed(2);
    return {
      title: { en: 'Refund issued', sv: 'Återbetalning gjord' },
      body: { en: `${amount} ${d.currency} is on its way back to you.`, sv: `${amount.replace('.', ',')} ${d.currency} är på väg tillbaka till dig.` },
      inbox: 'billing',
      link: '/billing',
      email: true,
    };
  },
};

export const isNotifiedType = (detailType: string): detailType is NotifiedType => Object.hasOwn(templates, detailType);

export function render(detailType: NotifiedType, data: unknown, meta: { occurredAt: string }): Message {
  return (templates[detailType] as (d: unknown, m: { occurredAt: string }) => Message)(data, meta);
}
