import type { Locale } from '../../i18n/config';

export interface DashboardMessages {
  studyNext: string;
  start: string;
  findingNext: string;
  noRecommendation: string;
  toCourses: string;
  /** Puts the recommendation off. */
  later: string;
  laterFailed: string;
  /** laterFailed when the session has ended: stands above the button to sign in. */
  laterSignedOut: string;
  nextLesson: (title: string) => string;
  allDone: string;
  toExams: string;
  noCourses: string;
  examsHeading: string;
  /** After the number: "% in your latest exam, not passed". */
  examLatest: (passed: boolean) => string;
  examsLabel: (count: number, first: string, last: string) => string;
  examsKey: string;
  noExercisesYet: string;
  passed: string;
  notPassed: string;
  practiseHeading: string;
  toMistakes: string;
  topic: (n: number) => string;
  /** After the name of a topic that links to a lesson, not to practice. */
  lesson: string;
  habitsHeading: string;
  activeDays: string;
  avgSession: string;
  streak: (longest: number) => string;
  /** After the number of days. */
  dayStreak: (days: number) => string;
  startStreak: string;
  streakFailed: string;
  days: (n: number) => string;
}

const MESSAGES: Record<Locale, DashboardMessages> = {
  en: {
    studyNext: 'Study next',
    start: 'Start',
    findingNext: 'Finding your next step…',
    noRecommendation: 'Pick any lesson in the courses.',
    toCourses: 'See the courses',
    later: 'Remind me tomorrow',
    laterFailed: 'The reminder was not saved. Try again.',
    laterSignedOut: 'Your session has ended, so the reminder was not saved. Sign in and try again.',
    nextLesson: (title) => `Next lesson: ${title}`,
    allDone: 'You have done every lesson. Test yourself with an exam.',
    toExams: 'Go to the exams',
    noCourses: 'The first courses are on their way.',
    examsHeading: 'Exam results',
    examLatest: (ok) => `% in your latest exam, ${ok ? 'passed' : 'not passed'}`,
    examsLabel: (n, a, b) => `${n} exam results from ${a} to ${b}, listed below`,
    noExercisesYet: 'no exercises yet',
    examsKey: 'Filled dot: passed. Hollow ring: not passed.',
    passed: 'passed',
    notPassed: 'not passed',
    practiseHeading: 'Practise the topics that cost most points',
    toMistakes: 'Go through my mistakes',
    topic: (n) => `Topic ${n}`,
    lesson: '(lesson)',
    habitsHeading: 'Study habits',
    activeDays: 'Active days in the last 30',
    avgSession: 'Average session',
    streak: (l) => `Streak, longest ${l}`,
    dayStreak: () => 'day streak',
    startStreak: 'Start a streak today',
    streakFailed: 'Your streak can’t be shown right now.',
    days: (n) => (n === 1 ? 'day' : 'days'),
  },
  sv: {
    studyNext: 'Plugga härnäst',
    start: 'Börja',
    findingNext: 'Letar upp ditt nästa steg…',
    noRecommendation: 'Välj en lektion i kurserna.',
    toCourses: 'Se kurserna',
    later: 'Påminn mig i morgon',
    laterFailed: 'Påminnelsen sparades inte. Försök igen.',
    laterSignedOut: 'Din session har gått ut, så påminnelsen sparades inte. Logga in och försök igen.',
    nextLesson: (title) => `Nästa lektion: ${title}`,
    allDone: 'Du är klar med alla lektioner. Testa dig med ett prov.',
    toExams: 'Gå till proven',
    noCourses: 'De första kurserna är på väg.',
    examsHeading: 'Provresultat',
    examLatest: (ok) => `% på ditt senaste prov, ${ok ? 'godkänt' : 'ej godkänt'}`,
    examsLabel: (n, a, b) => `${n} provresultat från ${a} till ${b}, listade nedan`,
    noExercisesYet: 'inga uppgifter än',
    examsKey: 'Fylld prick: godkänt. Ihålig ring: ej godkänt.',
    passed: 'godkänt',
    notPassed: 'ej godkänt',
    practiseHeading: 'Öva på ämnena som kostade flest poäng',
    toMistakes: 'Gå igenom mina misstag',
    topic: (n) => `Ämne ${n}`,
    lesson: '(lektion)',
    habitsHeading: 'Studievanor',
    activeDays: 'Aktiva dagar av de senaste 30',
    avgSession: 'Snitt per pass',
    streak: (l) => `Svit, längsta ${l}`,
    dayStreak: (n) => (n === 1 ? 'dag i svit' : 'dagar i svit'),
    startStreak: 'Börja en svit i dag',
    streakFailed: 'Din svit kan inte visas just nu.',
    days: (n) => (n === 1 ? 'dag' : 'dagar'),
  },
};

export function dashboardMessages(locale: Locale): DashboardMessages {
  return MESSAGES[locale];
}
