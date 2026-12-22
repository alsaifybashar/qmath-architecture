import type { Locale } from '../../i18n/config';

export interface DashboardMessages {
  studyNext: string;
  start: string;
  later: string;
  noRecommendation: string;
  progressHeading: string;
  progressLabel: (first: string, last: string, from: number, to: number) => string;
  noProgress: string;
  strengths: string;
  weaknesses: string;
  topic: (n: number) => string;
  mastery: (percent: number) => string;
  masteryUnit: string;
  habitsHeading: string;
  activeDays: string;
  avgSession: string;
  streak: (longest: number) => string;
  days: (n: number) => string;
  loading: string;
  hidden: string;
}

const MESSAGES: Record<Locale, DashboardMessages> = {
  en: {
    studyNext: 'Study next',
    start: 'Start',
    later: 'Remind me tomorrow',
    noRecommendation: 'You are up to date. Pick any course to keep going.',
    progressHeading: 'Progress over time',
    progressLabel: (a, b, from, to) => `Mastery from ${a} to ${b}: ${from} % to ${to} %`,
    noProgress: 'Your progress appears here after your first lessons and exercises.',
    strengths: 'Strengths',
    weaknesses: 'To work on',
    topic: (n) => `Topic ${n}`,
    mastery: (p) => `${p} % mastered`,
    habitsHeading: 'Study habits',
    masteryUnit: '% mastery',
    activeDays: 'Active days in the last 30',
    avgSession: 'Average session',
    streak: (l) => `Streak, longest ${l}`,
    days: (n) => (n === 1 ? 'day' : 'days'),
    loading: 'Loading your dashboard…',
    hidden: 'Your dashboard is not available right now. Lessons and exams work as usual.',
  },
  sv: {
    studyNext: 'Plugga härnäst',
    start: 'Börja',
    later: 'Påminn mig i morgon',
    noRecommendation: 'Du är i fas. Välj valfri kurs för att fortsätta.',
    progressHeading: 'Framsteg över tid',
    progressLabel: (a, b, from, to) => `Behärskning från ${a} till ${b}: ${from} % till ${to} %`,
    noProgress: 'Dina framsteg visas här efter dina första lektioner och övningar.',
    strengths: 'Styrkor',
    weaknesses: 'Att öva på',
    topic: (n) => `Ämne ${n}`,
    mastery: (p) => `${p} % behärskat`,
    habitsHeading: 'Studievanor',
    masteryUnit: '% behärskat',
    activeDays: 'Aktiva dagar av de senaste 30',
    avgSession: 'Snitt per pass',
    streak: (l) => `Svit, längsta ${l}`,
    days: (n) => (n === 1 ? 'dag' : 'dagar'),
    loading: 'Laddar din översikt…',
    hidden: 'Översikten är inte tillgänglig just nu. Lektioner och prov fungerar som vanligt.',
  },
};

export function dashboardMessages(locale: Locale): DashboardMessages {
  return MESSAGES[locale];
}
