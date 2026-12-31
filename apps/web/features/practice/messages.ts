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
  /** The links at the top of practice and of the review. */
  backToCourse: string;
  backToIsland: string;
  /** Instead, for a course that is no longer listed, and while the island is down. */
  backToCourses: string;
  backToDashboard: string;
  toLesson: string;
  readAbout: string;
  toWholeCourse: string;
  newSet: string;
  reviewTitle: string;
  reviewIntro: string;
  nothingDue: string;
  toIsland: string;
  toDashboard: string;
  moreReview: string;
  practiseMore: string;
  resultHeading: string;
  right: (right: number, graded: number) => string;
  grading: (n: number) => string;
  notGraded: (n: number) => string;
  retried: string;
  wrongIn: string;
  tomorrow: (topics: number) => string;
  /** Leads on: from an exercise without an answer, from one with an answer, and from the last one. */
  skip: string;
  next: string;
  seeResult: string;
  previous: string;
  mistakes: string;
}

const MESSAGES: Record<Locale, PracticeMessages> = {
  en: {
    title: 'Practise',
    intro: 'After each answer you can open the solution. Only your first answer to an exercise counts towards your mastery.',
    wholeCourse: 'The whole course',
    loadFailed: 'The exercises could not be loaded. Check your connection and try again.',
    retry: 'Try again',
    nothingNew: 'There is nothing new to practise here right now.',
    onlyRepeats: 'There is nothing new to practise here: you have tried every exercise. You can repeat them below, but that does not change your mastery.',
    onlyRepeatsTopic: 'There is nothing new to practise here: you have tried every exercise. You can repeat them below. That does not change your mastery, but it counts as review of the topic.',
    toCourse: 'Go to the lessons',
    backToCourse: 'Back to the course',
    backToIsland: 'Back to your island',
    backToCourses: 'Back to the courses',
    backToDashboard: 'Back to the dashboard',
    toLesson: 'Go to the lesson',
    readAbout: 'Read about it:',
    toWholeCourse: 'Practise the whole course',
    newSet: 'New set',
    reviewTitle: 'Your review for today',
    reviewIntro: 'Mixed exercises on the topics that are due for review. After each answer you can open the solution. Repeating an exercise does not change your mastery, but it counts as review of its topic.',
    nothingDue: 'There is nothing to review right now.',
    toIsland: 'Go to your island',
    toDashboard: 'Go to the dashboard',
    moreReview: 'Look for more to review',
    practiseMore: 'Practise more:',
    resultHeading: 'Your result',
    right: (right, graded) => `${right} of ${graded} right.`,
    grading: (n) => (n === 1 ? '1 answer is still being graded.' : `${n} answers are still being graded.`),
    notGraded: (n) => (n === 1 ? '1 answer could not be graded.' : `${n} answers could not be graded.`),
    retried: 'An exercise you answered wrong counts as wrong here, also when you got it right later.',
    wrongIn: 'Topics with a wrong answer:',
    tomorrow: (n) => (n === 1 ? 'This topic returns for review tomorrow.' : 'These topics return for review tomorrow.'),
    skip: 'Skip',
    next: 'Continue',
    seeResult: 'See the result',
    previous: 'Previous exercise',
    mistakes: 'Look at what went wrong:',
  },
  sv: {
    title: 'Öva',
    intro: 'Efter varje svar kan du öppna lösningen. Bara ditt första svar på en övning räknas i hur mycket du behärskar.',
    wholeCourse: 'Hela kursen',
    loadFailed: 'Övningarna kunde inte laddas. Kontrollera anslutningen och försök igen.',
    retry: 'Försök igen',
    nothingNew: 'Det finns inget nytt att öva på här just nu.',
    onlyRepeats: 'Det finns inget nytt att öva på här: du har provat alla övningar. Du kan göra om dem nedan, men det ändrar inte hur mycket du behärskar.',
    onlyRepeatsTopic: 'Det finns inget nytt att öva på här: du har provat alla övningar. Du kan göra om dem nedan. Det ändrar inte hur mycket du behärskar, men det räknas som repetition av ämnet.',
    toCourse: 'Till lektionerna',
    backToCourse: 'Tillbaka till kursen',
    backToIsland: 'Tillbaka till din ö',
    backToCourses: 'Tillbaka till kurserna',
    backToDashboard: 'Tillbaka till översikten',
    toLesson: 'Till lektionen',
    readAbout: 'Läs om det:',
    toWholeCourse: 'Öva på hela kursen',
    newSet: 'Nya övningar',
    reviewTitle: 'Dagens repetition',
    reviewIntro: 'Blandade övningar på de ämnen som det är dags att repetera. Efter varje svar kan du öppna lösningen. Att göra om en övning ändrar inte hur mycket du behärskar, men det räknas som repetition av ämnet.',
    nothingDue: 'Det finns inget att repetera just nu.',
    toIsland: 'Till din ö',
    toDashboard: 'Till översikten',
    moreReview: 'Leta efter mer att repetera',
    practiseMore: 'Öva mer:',
    resultHeading: 'Ditt resultat',
    right: (right, graded) => `${right} av ${graded} rätt.`,
    grading: (n) => `${n} svar rättas fortfarande.`,
    notGraded: (n) => `${n} svar kunde inte rättas.`,
    retried: 'En övning som du svarade fel på räknas som fel här, även om du fick rätt senare.',
    wrongIn: 'Ämnen med fel svar:',
    tomorrow: (n) => (n === 1 ? 'Ämnet kommer tillbaka för repetition i morgon.' : 'Ämnena kommer tillbaka för repetition i morgon.'),
    skip: 'Hoppa över',
    next: 'Fortsätt',
    seeResult: 'Se resultatet',
    previous: 'Föregående övning',
    mistakes: 'Titta på det som blev fel:',
  },
};

export function practiceMessages(locale: Locale): PracticeMessages {
  return MESSAGES[locale];
}
