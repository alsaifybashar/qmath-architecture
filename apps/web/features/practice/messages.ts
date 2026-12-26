import type { Locale } from '../../i18n/config';

export interface PracticeMessages {
  title: string;
  intro: string;
  wholeCourse: string;
  loadFailed: string;
  retry: string;
  nothingNew: string;
  onlyRepeats: string;
  toCourse: string;
  toWholeCourse: string;
  newSet: string;
}

const MESSAGES: Record<Locale, PracticeMessages> = {
  en: {
    title: 'Practise',
    intro: 'You see the solution after each answer. Only your first answer to an exercise counts towards your mastery.',
    wholeCourse: 'The whole course',
    loadFailed: 'The exercises could not be loaded. Check your connection and try again.',
    retry: 'Try again',
    nothingNew: 'There is nothing new to practise here right now.',
    onlyRepeats: 'There is nothing new to practise here: you have tried every exercise. You can repeat them below, but that does not change your mastery.',
    toCourse: 'Go to the lessons',
    toWholeCourse: 'Practise the whole course',
    newSet: 'New set',
  },
  sv: {
    title: 'Öva',
    intro: 'Du ser lösningen efter varje svar. Bara ditt första svar på en övning räknas i hur mycket du behärskar.',
    wholeCourse: 'Hela kursen',
    loadFailed: 'Övningarna kunde inte laddas. Kontrollera anslutningen och försök igen.',
    retry: 'Försök igen',
    nothingNew: 'Det finns inget nytt att öva på här just nu.',
    onlyRepeats: 'Det finns inget nytt att öva på här: du har provat alla övningar. Du kan göra om dem nedan, men det ändrar inte hur mycket du behärskar.',
    toCourse: 'Till lektionerna',
    toWholeCourse: 'Öva på hela kursen',
    newSet: 'Nya övningar',
  },
};

export function practiceMessages(locale: Locale): PracticeMessages {
  return MESSAGES[locale];
}
