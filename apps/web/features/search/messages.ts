import type { Locale } from '../../i18n/config';

export interface SearchMessages {
  label: string;
  results: string;
  found: (count: number) => string;
  /** The next step after a search that found nothing. */
  tryAgain: (hasCourses: boolean) => string;
  topics: string;
  headings: string;
}

const MESSAGES: Record<Locale, SearchMessages> = {
  en: {
    label: 'Search for a lesson, topic or heading',
    results: 'Search results',
    found: (count) => (count === 0 ? 'No lessons match your search.' : count === 1 ? '1 lesson found' : `${count} lessons found`),
    tryAgain: (hasCourses) => (hasCourses ? 'Try a shorter word, or pick a course from the list.' : 'Try a shorter word.'),
    topics: 'Topics:',
    headings: 'In the lesson:',
  },
  sv: {
    label: 'Sök efter en lektion, ett ämne eller en rubrik',
    results: 'Sökresultat',
    found: (count) => (count === 0 ? 'Inga lektioner matchar sökningen.' : count === 1 ? '1 lektion hittades' : `${count} lektioner hittades`),
    tryAgain: (hasCourses) => (hasCourses ? 'Prova ett kortare ord, eller välj en kurs i listan.' : 'Prova ett kortare ord.'),
    topics: 'Ämnen:',
    headings: 'I lektionen:',
  },
};

export function searchMessages(locale: Locale): SearchMessages {
  return MESSAGES[locale];
}
