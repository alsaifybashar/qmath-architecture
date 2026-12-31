import type { Locale } from '../../i18n/config';
import type { Problem } from './api';

export interface TutorMessages {
  heading: string;
  noContext: string;
  conversation: string;
  empty: string;
  questionLabel: string;
  questionHint: string;
  ask: string;
  you: string;
  tutor: string;
  answering: string;
  answered: string;
  degraded: string;
  remaining: (daily: number) => string;
  quotaExhausted: string;
  quotaResets: (when: string) => string;
  unavailable: string;
  busy: string;
  inExam: string;
  tierRequired: string;
  seePlans: string;
  signedOut: string;
  conflict: string;
  interrupted: string;
  failed: string;
}

const MESSAGES: Record<Locale, TutorMessages> = {
  en: {
    heading: 'Tutor',
    noContext: 'Open the tutor from a lesson or an exercise to ask about it.',
    conversation: 'Conversation',
    empty: 'Your questions and the answers show up here.',
    questionLabel: 'Your question',
    questionHint: 'Enter sends, Shift+Enter adds a new line.',
    ask: 'Ask',
    you: 'You',
    tutor: 'Tutor',
    answering: 'The tutor is answering…',
    answered: 'The tutor has answered.',
    degraded: 'The tutor is busy, so answers are shorter right now.',
    remaining: (daily) => `${daily} questions left today.`,
    quotaExhausted: 'You have used all your tutor questions for now. The lesson still works as usual.',
    quotaResets: (when) => `New questions from ${when}.`,
    unavailable: 'The tutor is not available right now. The lesson still works as usual.',
    busy: 'The tutor is busy. Try again in a few seconds.',
    inExam: 'The tutor is closed while you have an exam in progress.',
    tierRequired: 'The tutor is part of Premium.',
    seePlans: 'See plans',
    signedOut: 'Sign in again to ask the tutor.',
    conflict: 'Another answer is still on its way. Wait for it to finish.',
    interrupted: 'The answer was interrupted. Your question was not counted; try again.',
    failed: 'That did not work. Try again.',
  },
  sv: {
    heading: 'Handledare',
    noContext: 'Öppna handledaren från en lektion eller en övning för att fråga om den.',
    conversation: 'Konversation',
    empty: 'Dina frågor och svaren visas här.',
    questionLabel: 'Din fråga',
    questionHint: 'Enter skickar, Skift+Enter ger en ny rad.',
    ask: 'Fråga',
    you: 'Du',
    tutor: 'Handledare',
    answering: 'Handledaren svarar…',
    answered: 'Handledaren har svarat.',
    degraded: 'Handledaren har mycket att göra, så svaren är kortare just nu.',
    remaining: (daily) => `${daily} frågor kvar i dag.`,
    quotaExhausted: 'Du har använt alla dina frågor till handledaren för tillfället. Lektionen fungerar som vanligt.',
    quotaResets: (when) => `Nya frågor från ${when}.`,
    unavailable: 'Handledaren är inte tillgänglig just nu. Lektionen fungerar som vanligt.',
    busy: 'Handledaren är upptagen. Försök igen om några sekunder.',
    inExam: 'Handledaren är stängd medan du har ett pågående prov.',
    tierRequired: 'Handledaren ingår i Premium.',
    seePlans: 'Se abonnemang',
    signedOut: 'Logga in igen för att fråga handledaren.',
    conflict: 'Ett annat svar är fortfarande på väg. Vänta tills det är klart.',
    interrupted: 'Svaret avbröts. Frågan räknades inte; försök igen.',
    failed: 'Det gick inte. Försök igen.',
  },
};

export function tutorMessages(locale: Locale): TutorMessages {
  return MESSAGES[locale];
}

/** The notice for a refused or failed question (api.md §2.3, §5). Every outage reads as "the lesson still works". */
export function problemText(m: TutorMessages, locale: Locale, problem: Problem): string {
  switch (problem.code) {
    case 'QUOTA_EXCEEDED':
      return m.quotaExhausted;
    case 'TUTOR_BUSY':
      return m.busy;
    case 'IN_EXAM':
      return m.inExam;
    case 'TIER_REQUIRED':
      return m.tierRequired;
    case 'MAINTENANCE':
      return problem.message?.[locale] ?? m.unavailable;
    case 'TUTOR_UNAVAILABLE':
      return m.unavailable;
  }
  if (problem.status === 401) return m.signedOut;
  if (problem.status === 409) return m.conflict;
  if (problem.status === 0 || problem.status >= 500) return m.unavailable;
  return m.failed;
}
