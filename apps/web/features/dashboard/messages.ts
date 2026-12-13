import type { Locale } from '../../i18n/config';

export interface DashboardMessages {
  heading: string;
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
  habitsHeading: string;
  activeDays: (n: number) => string;
  avgSession: (min: number) => string;
  streak: (current: number, longest: number) => string;
  loading: string;
  hidden: string;
}

const MESSAGES: Record<Locale, DashboardMessages> = {
  en: {
    heading: 'Dashboard',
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
    activeDays: (n) => `${n} active days in the last 30`,
    avgSession: (m) => `${m} min per session on average`,
    streak: (c, l) => `Streak: ${c} days (longest ${l})`,
    loading: 'Loading your dashboard…',
    hidden: 'Your dashboard is not available right now. Lessons and exams work as usual.',
  },
  sv: {
    heading: 'Översikt',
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
    activeDays: (n) => `${n} aktiva dagar av de senaste 30`,
    avgSession: (m) => `${m} min per pass i snitt`,
    streak: (c, l) => `Svit: ${c} dagar (längsta ${l})`,
    loading: 'Laddar din översikt…',
    hidden: 'Översikten är inte tillgänglig just nu. Lektioner och prov fungerar som vanligt.',
  },
};

export function dashboardMessages(locale: Locale): DashboardMessages {
  return MESSAGES[locale];
}
