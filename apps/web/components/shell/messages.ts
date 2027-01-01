import type { Locale } from '../../i18n/config';
import type { SectionKey } from './sections';

export interface ShellMessages {
  skipToContent: string;
  mainNav: string;
  /** `more`: the phone's tab with the sections that are not tabs. */
  sections: Record<SectionKey | 'more', string>;
  account: string;
  signedOut: string;
  signIn: string;
  createAccount: string;
  unavailableBadge: string;
  /** Before the number, as in "unread: 1": one wording for every count. */
  unread: string;
  maintenanceHeading: string;
  maintenanceBody: string;
  errorHeading: string;
  errorBody: string;
  retry: string;
  notFoundHeading: string;
  notFoundBody: string;
  backHome: string;
  toCourses: string;
}

/** The shell's strings. Kept with the shell so it can change without touching the app-wide bundles. */
const MESSAGES: Record<Locale, ShellMessages> = {
  en: {
    skipToContent: 'Skip to content',
    mainNav: 'Main',
    sections: {
      dashboard: 'Dashboard',
      courses: 'Courses',
      library: 'Library',
      exams: 'Exams',
      planner: 'Planner',
      tutor: 'Tutor',
      island: 'Island',
      inbox: 'Notifications',
      more: 'More',
    },
    account: 'Account',
    signedOut: 'Sign in to see this page. Courses and lessons are open to everyone.',
    signIn: 'Sign in',
    createAccount: 'Create an account',
    unavailableBadge: '(unavailable)',
    unread: 'unread',
    maintenanceHeading: 'Temporarily unavailable',
    maintenanceBody: 'This part of Formla is under maintenance. Lessons and the rest of the app still work.',
    errorHeading: 'Something went wrong',
    errorBody: 'This part of the page could not load. The rest of Formla still works.',
    retry: 'Try again',
    notFoundHeading: 'Page not found',
    notFoundBody: 'There is no page at this address. It may have moved, or the link may be wrong.',
    backHome: 'Go to the home page',
    toCourses: 'Go to the courses',
  },
  sv: {
    skipToContent: 'Hoppa till innehållet',
    mainNav: 'Huvudmeny',
    sections: {
      dashboard: 'Översikt',
      courses: 'Kurser',
      library: 'Bibliotek',
      exams: 'Prov',
      planner: 'Planering',
      tutor: 'Handledare',
      island: 'Ön',
      inbox: 'Notiser',
      more: 'Mer',
    },
    account: 'Konto',
    signedOut: 'Logga in för att se den här sidan. Kurser och lektioner är öppna för alla.',
    signIn: 'Logga in',
    createAccount: 'Skapa konto',
    unavailableBadge: '(ej tillgänglig)',
    unread: 'olästa',
    maintenanceHeading: 'Tillfälligt otillgänglig',
    maintenanceBody: 'Den här delen av Formla har underhåll. Lektionerna och resten av appen fungerar som vanligt.',
    errorHeading: 'Något gick fel',
    errorBody: 'Den här delen av sidan kunde inte laddas. Resten av Formla fungerar.',
    retry: 'Försök igen',
    notFoundHeading: 'Sidan hittades inte',
    notFoundBody: 'Det finns ingen sida på den här adressen. Den kan ha flyttats, eller så är länken fel.',
    backHome: 'Till startsidan',
    toCourses: 'Gå till kurserna',
  },
};

export function shellMessages(locale: Locale): ShellMessages {
  return MESSAGES[locale];
}
