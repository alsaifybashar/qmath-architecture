import type { Locale } from '../../i18n/config';

export interface PracticeMessages {
  title: string;
  intro: string;
  wholeCourse: string;
  loadFailed: string;
  retry: string;
  nothingNew: string;
  onlyRepeats: string;
  onlyRepeatsTopic: string;
  toCourse: string;
  toWholeCourse: string;
  newSet: string;
  reviewTitle: string;
  reviewIntro: string;
  nothingDue: string;
  toDashboard: string;
  moreReview: string;
  practiseMore: string;
  resultHeading: string;
  right: (right: number, graded: number) => string;
  grading: (n: number) => string;
  notGraded: (n: number) => string;
  retried: string;
  wrongIn: (topics: readonly string[]) => string;
  tomorrow: (topics: number) => string;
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
    onlyRepeatsTopic: 'There is nothing new to practise here: you have tried every exercise. You can repeat them below. That does not change your mastery, but it counts as review of the topic.',
    toCourse: 'Go to the lessons',
    toWholeCourse: 'Practise the whole course',
    newSet: 'New set',
    reviewTitle: 'Your review for today',
    reviewIntro: 'Mixed exercises on the topics that are due for review. You see the solution after each answer. Repeating an exercise does not change your mastery, but it counts as review of its topic.',
    nothingDue: 'There is nothing to review right now.',
    toDashboard: 'Go to the dashboard',
    moreReview: 'Look for more to review',
    practiseMore: 'Practise more:',
    resultHeading: 'Your result',
    right: (right, graded) => `${right} of ${graded} right.`,
    grading: (n) => (n === 1 ? '1 answer is still being graded.' : `${n} answers are still being graded.`),
    notGraded: (n) => (n === 1 ? '1 answer could not be graded.' : `${n} answers could not be graded.`),
    retried: 'An exercise you answered wrong counts as wrong here, also when you got it right later.',
    wrongIn: (topics) => `Topics with a wrong answer: ${topics.join(', ')}.`,
    tomorrow: (n) => (n === 1 ? 'This topic returns for review tomorrow.' : 'These topics return for review tomorrow.'),
  },
  sv: {
    title: 'Öva',
    intro: 'Du ser lösningen efter varje svar. Bara ditt första svar på en övning räknas i hur mycket du behärskar.',
    wholeCourse: 'Hela kursen',
    loadFailed: 'Övningarna kunde inte laddas. Kontrollera anslutningen och försök igen.',
    retry: 'Försök igen',
    nothingNew: 'Det finns inget nytt att öva på här just nu.',
    onlyRepeats: 'Det finns inget nytt att öva på här: du har provat alla övningar. Du kan göra om dem nedan, men det ändrar inte hur mycket du behärskar.',
    onlyRepeatsTopic: 'Det finns inget nytt att öva på här: du har provat alla övningar. Du kan göra om dem nedan. Det ändrar inte hur mycket du behärskar, men det räknas som repetition av ämnet.',
    toCourse: 'Till lektionerna',
    toWholeCourse: 'Öva på hela kursen',
    newSet: 'Nya övningar',
    reviewTitle: 'Dagens repetition',
    reviewIntro: 'Blandade övningar på de ämnen som det är dags att repetera. Du ser lösningen efter varje svar. Att göra om en övning ändrar inte hur mycket du behärskar, men det räknas som repetition av ämnet.',
    nothingDue: 'Det finns inget att repetera just nu.',
    toDashboard: 'Till översikten',
    moreReview: 'Leta efter mer att repetera',
    practiseMore: 'Öva mer:',
    resultHeading: 'Ditt resultat',
    right: (right, graded) => `${right} av ${graded} rätt.`,
    grading: (n) => `${n} svar rättas fortfarande.`,
    notGraded: (n) => `${n} svar kunde inte rättas.`,
    retried: 'En övning som du svarade fel på räknas som fel här, även om du fick rätt senare.',
    wrongIn: (topics) => `Ämnen med fel svar: ${topics.join(', ')}.`,
    tomorrow: (n) => (n === 1 ? 'Ämnet kommer tillbaka för repetition i morgon.' : 'Ämnena kommer tillbaka för repetition i morgon.'),
  },
};

export function practiceMessages(locale: Locale): PracticeMessages {
  return MESSAGES[locale];
}
