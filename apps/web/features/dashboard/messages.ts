import type { Locale } from '../../i18n/config';

export interface DashboardMessages {
  studyNext: string;
  start: string;
  later: string;
  findingNext: string;
  laterFailed: string;
  /** laterFailed when the session has ended: stands above the button to sign in. */
  laterSignedOut: string;
  noRecommendation: string;
  toCourses: string;
  nextLesson: (title: string) => string;
  allDone: string;
  toExams: string;
  noCourses: string;
  reviewHeading: string;
  reviewIntro: string;
  startReview: string;
  progressHeading: string;
  progressFold: string;
  foldTeaser: (activeDays: number) => string;
  progressLabel: (first: string, last: string, from: number, to: number) => string;
  noProgress: string;
  examsHeading: string;
  /** After the number: "% in your latest exam, not passed". */
  examLatest: (passed: boolean) => string;
  examsLabel: (count: number, first: string, last: string) => string;
  examsKey: string;
  examsList: string;
  noExercisesYet: string;
  passed: string;
  notPassed: string;
  practiseHeading: string;
  strengths: string;
  weaknesses: string;
  toMistakes: string;
  topic: (n: number) => string;
  /** After the name of a topic that links to a lesson, not to practice. */
  lesson: string;
  mastery: (percent: number) => string;
  masteryUnit: string;
  habitsHeading: string;
  activeDays: string;
  avgSession: string;
  streak: (longest: number) => string;
  streakNow: (days: number) => string;
  days: (n: number) => string;
  loading: string;
  hidden: string;
}

const MESSAGES: Record<Locale, DashboardMessages> = {
  en: {
    studyNext: 'Study next',
    start: 'Start',
    later: 'Remind me tomorrow',
    findingNext: 'Finding your next step…',
    laterFailed: 'The reminder was not saved. Try again.',
    laterSignedOut: 'Your session has ended, so the reminder was not saved. Sign in and try again.',
    noRecommendation: 'Pick any lesson in the courses.',
    toCourses: 'See the courses',
    nextLesson: (title) => `Next lesson: ${title}`,
    allDone: 'You have done every lesson. Test yourself with an exam.',
    toExams: 'Go to the exams',
    noCourses: 'The first courses are on their way.',
    reviewHeading: 'Review today',
    reviewIntro: 'A short practice now helps you remember.',
    startReview: 'Start the review',
    progressHeading: 'Progress over time',
    progressFold: 'Your progress',
    foldTeaser: (n) => `${n} of the last 30 days`,
    progressLabel: (a, b, from, to) => `Mastery from ${a} to ${b}: ${from} % to ${to} %`,
    noProgress: 'This chart is updated overnight. It appears the day after you start studying.',
    examsHeading: 'Exam results',
    examLatest: (ok) => `% in your latest exam, ${ok ? 'passed' : 'not passed'}`,
    examsLabel: (n, a, b) => `${n} exam results from ${a} to ${b}, listed below`,
    examsList: 'All exam results',
    noExercisesYet: 'no exercises yet',
    examsKey: 'Filled dot: passed. Hollow ring: not passed.',
    passed: 'passed',
    notPassed: 'not passed',
    practiseHeading: 'Practise the topics that cost most points',
    strengths: 'Strengths',
    weaknesses: 'To work on',
    toMistakes: 'Go through my mistakes',
    topic: (n) => `Topic ${n}`,
    lesson: '(lesson)',
    mastery: (p) => `${p} % mastered`,
    habitsHeading: 'Study habits',
    masteryUnit: '% mastery',
    activeDays: 'Active days in the last 30',
    avgSession: 'Average session',
    streak: (l) => `Streak, longest ${l}`,
    streakNow: (n) => (n === 0 ? 'Start a streak today' : `${n}-day streak`),
    days: (n) => (n === 1 ? 'day' : 'days'),
    loading: 'Loading your dashboard…',
    hidden: 'Your dashboard is not available right now. Lessons and exams work as usual.',
  },
  sv: {
    studyNext: 'Plugga härnäst',
    start: 'Börja',
    later: 'Påminn mig i morgon',
    findingNext: 'Letar upp ditt nästa steg…',
    laterFailed: 'Påminnelsen sparades inte. Försök igen.',
    laterSignedOut: 'Din session har gått ut, så påminnelsen sparades inte. Logga in och försök igen.',
    noRecommendation: 'Välj en lektion i kurserna.',
    toCourses: 'Se kurserna',
    nextLesson: (title) => `Nästa lektion: ${title}`,
    allDone: 'Du är klar med alla lektioner. Testa dig med ett prov.',
    toExams: 'Gå till proven',
    noCourses: 'De första kurserna är på väg.',
    reviewHeading: 'Repetera i dag',
    reviewIntro: 'Öva en kort stund nu, så minns du bättre.',
    startReview: 'Starta repetitionen',
    progressHeading: 'Framsteg över tid',
    progressFold: 'Dina framsteg',
    foldTeaser: (n) => `${n} av de senaste 30 dagarna`,
    progressLabel: (a, b, from, to) => `Behärskning från ${a} till ${b}: ${from} % till ${to} %`,
    noProgress: 'Diagrammet uppdateras under natten. Det visas dagen efter att du har börjat plugga.',
    examsHeading: 'Provresultat',
    examLatest: (ok) => `% på ditt senaste prov, ${ok ? 'godkänt' : 'ej godkänt'}`,
    examsLabel: (n, a, b) => `${n} provresultat från ${a} till ${b}, listade nedan`,
    examsList: 'Alla provresultat',
    noExercisesYet: 'inga uppgifter än',
    examsKey: 'Fylld prick: godkänt. Ihålig ring: ej godkänt.',
    passed: 'godkänt',
    notPassed: 'ej godkänt',
    practiseHeading: 'Öva på ämnena som kostade flest poäng',
    strengths: 'Styrkor',
    weaknesses: 'Att öva på',
    toMistakes: 'Gå igenom mina misstag',
    topic: (n) => `Ämne ${n}`,
    lesson: '(lektion)',
    mastery: (p) => `${p} % behärskat`,
    habitsHeading: 'Studievanor',
    masteryUnit: '% behärskat',
    activeDays: 'Aktiva dagar av de senaste 30',
    avgSession: 'Snitt per pass',
    streak: (l) => `Svit, längsta ${l}`,
    streakNow: (n) => (n === 0 ? 'Börja en svit i dag' : n === 1 ? '1 dag i svit' : `${n} dagar i svit`),
    days: (n) => (n === 1 ? 'dag' : 'dagar'),
    loading: 'Laddar din översikt…',
    hidden: 'Översikten är inte tillgänglig just nu. Lektioner och prov fungerar som vanligt.',
  },
};

export function dashboardMessages(locale: Locale): DashboardMessages {
  return MESSAGES[locale];
}
