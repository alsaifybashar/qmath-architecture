import type { Locale } from '../../i18n/config';

export interface FormulaMessages {
  /** The link on the course page, and the page's title until the course's name has loaded. */
  heading: string;
  courseHeading: (course: string) => string;
  print: string;
  empty: string;
  premiumRequired: string;
  /** premiumRequired while billing is off: nothing to upgrade to yet. */
  unavailable: string;
}

const MESSAGES: Record<Locale, FormulaMessages> = {
  en: {
    heading: 'Formula sheet',
    courseHeading: (course) => `Formula sheet: ${course}`,
    print: 'Print',
    empty: 'This course has no formula sheet yet.',
    premiumRequired: 'There are more formulas in the Premium lessons of this course.',
    unavailable: 'This course has more formulas, in lessons that are not available yet.',
  },
  sv: {
    heading: 'Formelblad',
    courseHeading: (course) => `Formelblad: ${course}`,
    print: 'Skriv ut',
    empty: 'Den här kursen har inget formelblad än.',
    premiumRequired: 'Det finns fler formler i kursens Premium-lektioner.',
    unavailable: 'Kursen har fler formler, i lektioner som inte är tillgängliga än.',
  },
};

export function formulaMessages(locale: Locale): FormulaMessages {
  return MESSAGES[locale];
}
