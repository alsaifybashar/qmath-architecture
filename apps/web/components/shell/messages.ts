import type { Locale } from '../../i18n/config';
import type { SectionKey } from './sections';

export interface ShellMessages {
  skipToContent: string;
  mainNav: string;
  sections: Record<SectionKey, string>;
  account: string;
  signedOut: string;
  signIn: string;
  createAccount: string;
  unavailableBadge: string;
  /** Before the number, as in "unread: 1": one wording for every count. */
  unread: string;
  maintenanceHeading: string;
  maintenanceBody: string;
  comingSoon: string;
  errorHeading: string;
  errorBody: string;
  retry: string;
}

/** The shell's strings. Kept with the shell so it can change without touching the app-wide bundles. */
const MESSAGES: Record<Locale, ShellMessages> = {
  en: {
    skipToContent: 'Skip to content',
    mainNav: 'Main',
    sections: {
      dashboard: 'Dashboard',
      courses: 'Courses',
      exams: 'Exams',
      planner: 'Planner',
      tutor: 'Tutor',
      city: 'City',
      inbox: 'Notifications',
    },
    account: 'Account',
    signedOut: 'Sign in to see this page. Courses and lessons are open to everyone.',
    signIn: 'Sign in',
    createAccount: 'Create an account',
    unavailableBadge: '(unavailable)',
    unread: 'unread',
    maintenanceHeading: 'Temporarily unavailable',
    maintenanceBody: 'This part of Qmath is under maintenance. Lessons and the rest of the app still work.',
    comingSoon: 'This section is on its way.',
    errorHeading: 'Something went wrong',
    errorBody: 'This part of the page could not load. The rest of Qmath still works.',
    retry: 'Try again',
  },
  sv: {
    skipToContent: 'Hoppa till innehållet',
    mainNav: 'Huvudmeny',
    sections: {
      dashboard: 'Översikt',
      courses: 'Kurser',
      exams: 'Prov',
      planner: 'Planering',
      tutor: 'Handledare',
      city: 'Staden',
      inbox: 'Notiser',
    },
    account: 'Konto',
    signedOut: 'Logga in för att se den här sidan. Kurser och lektioner är öppna för alla.',
    signIn: 'Logga in',
    createAccount: 'Skapa konto',
    unavailableBadge: '(ej tillgänglig)',
    unread: 'olästa',
    maintenanceHeading: 'Tillfälligt otillgänglig',
    maintenanceBody: 'Den här delen av Qmath har underhåll. Lektionerna och resten av appen fungerar som vanligt.',
    comingSoon: 'Den här delen kommer snart.',
    errorHeading: 'Något gick fel',
    errorBody: 'Den här delen av sidan kunde inte laddas. Resten av Qmath fungerar.',
    retry: 'Försök igen',
  },
};

export function shellMessages(locale: Locale): ShellMessages {
  return MESSAGES[locale];
}
