import type { Locale } from '../../i18n/config';
import type { SectionKey } from './sections';

export interface ShellMessages {
  skipToContent: string;
  mainNav: string;
  sections: Record<SectionKey, string>;
  unavailableBadge: string;
  maintenanceHeading: string;
  maintenanceBody: string;
  comingSoon: string;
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
    },
    unavailableBadge: '(unavailable)',
    maintenanceHeading: 'Temporarily unavailable',
    maintenanceBody: 'This part of Qmath is under maintenance. Lessons and the rest of the app still work.',
    comingSoon: 'This section is on its way.',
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
    },
    unavailableBadge: '(ej tillgänglig)',
    maintenanceHeading: 'Tillfälligt otillgänglig',
    maintenanceBody: 'Den här delen av Qmath har underhåll. Lektionerna och resten av appen fungerar som vanligt.',
    comingSoon: 'Den här delen kommer snart.',
  },
};

export function shellMessages(locale: Locale): ShellMessages {
  return MESSAGES[locale];
}
