import type { Locale } from '../../i18n/config';

export interface LessonMessages {
  coursesHeading: string;
  noCourses: string;
  premiumBadge: string;
  loading: string;
  loadFailed: string;
  premiumRequired: string;
  /** premiumRequired while billing is off: nothing to upgrade to yet. */
  unavailable: string;
  notFound: string;
  backToCourses: string;
  backToCourse: string;
  chapters: string;
  askTutor: string;
}

const MESSAGES: Record<Locale, LessonMessages> = {
  en: {
    coursesHeading: 'Courses',
    noCourses: 'No courses are published yet.',
    premiumBadge: 'Premium',
    loading: 'Loading…',
    loadFailed: 'This content could not be loaded. Check your connection and reload the page.',
    premiumRequired: 'This lesson is part of Premium. Upgrade your plan to read it.',
    unavailable: 'This lesson is not available yet.',
    notFound: 'This lesson is not in the course.',
    backToCourses: 'All courses',
    backToCourse: 'Back to the course',
    chapters: 'Chapters',
    askTutor: 'Ask the tutor about this lesson',
  },
  sv: {
    coursesHeading: 'Kurser',
    noCourses: 'Inga kurser är publicerade än.',
    premiumBadge: 'Premium',
    loading: 'Laddar…',
    loadFailed: 'Innehållet kunde inte laddas. Kontrollera anslutningen och ladda om sidan.',
    premiumRequired: 'Den här lektionen ingår i Premium. Uppgradera din plan för att läsa den.',
    unavailable: 'Den här lektionen är inte tillgänglig än.',
    notFound: 'Lektionen finns inte i kursen.',
    backToCourses: 'Alla kurser',
    backToCourse: 'Tillbaka till kursen',
    chapters: 'Kapitel',
    askTutor: 'Fråga handledaren om den här lektionen',
  },
};

export function lessonMessages(locale: Locale): LessonMessages {
  return MESSAGES[locale];
}
