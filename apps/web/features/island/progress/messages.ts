import type { Locale } from '../../../i18n/config';

export interface ProgressMessages {
  heading: string;
  back: string;
  loading: string;
  daysFailed: string;
  strengthFailed: string;
  yearHeading: string;
  totalXp: string;
  totalFocus: string;
  totalDays: string;
  metric: string;
  focus: string;
  noStudy: string;
  heatmap: string;
  /** After `heatmap`, when there is a table. */
  sameInTable: string;
  legend: string;
  dayValues: (date: string, xp: number, focus: string) => string;
  dayEmpty: (date: string) => string;
  showTable: string;
  tableCaption: string;
  date: string;
  topicsHeading: string;
  topicsHint: string;
  noTopics: string;
  strengthHeading: string;
  strengthHint: string;
  noStrength: string;
  achievementsHeading: string;
  achievementsFailed: string;
  unlocked: string;
  countOf: (current: number, target: number) => string;
  monthHint: string;
  lastSevenDays: string;
  thisWeek: string;
}

const MESSAGES: Record<Locale, ProgressMessages> = {
  en: {
    heading: 'Your progress',
    back: 'Back to your island',
    loading: 'Loading your progress…',
    daysFailed: 'Your study days cannot be shown right now. Nothing is lost.',
    strengthFailed: 'The strength of your topics cannot be shown right now. Nothing is lost.',
    yearHeading: 'The last year',
    totalXp: 'XP',
    totalFocus: 'Focus time',
    totalDays: 'Days with study',
    metric: 'Show',
    focus: 'Focus time',
    noStudy: 'No study days yet. The first lesson, exercise or focus session puts a mark in the calendar.',
    heatmap: 'Study days of the last 53 weeks. Left and right move a week, up and down a day.',
    sameInTable: 'The table below has the same numbers.',
    legend: 'A larger square is more:',
    dayValues: (date, xp, focus) => `${date}: ${xp} XP, ${focus} focus time`,
    dayEmpty: (date) => `${date}: no study`,
    showTable: 'Show the days as a table',
    tableCaption: 'Days with study, newest first',
    date: 'Date',
    topicsHeading: 'XP and focus time by topic',
    topicsHint: 'From the last year. An exam on several topics counts for each of them.',
    noTopics: 'No topic has XP or focus time yet.',
    strengthHeading: 'Strength of each topic',
    strengthHint: 'How much of a topic you master, from your answers in practice and exams.',
    noStrength: 'Solve an exercise to see how strong you are in its topic.',
    achievementsHeading: 'Achievements',
    achievementsFailed: 'Your achievements cannot be shown right now. Nothing is lost.',
    unlocked: 'Unlocked',
    countOf: (current, target) => `${current} of ${target}`,
    monthHint: 'Focus minutes for each day',
    lastSevenDays: 'Last seven days',
    thisWeek: 'This week',
  },
  sv: {
    heading: 'Dina framsteg',
    back: 'Tillbaka till din ö',
    loading: 'Laddar dina framsteg…',
    daysFailed: 'Dina studiedagar kan inte visas just nu. Inget har gått förlorat.',
    strengthFailed: 'Hur stark du är i dina ämnen kan inte visas just nu. Inget har gått förlorat.',
    yearHeading: 'Det senaste året',
    totalXp: 'XP',
    totalFocus: 'Fokustid',
    totalDays: 'Dagar med studier',
    metric: 'Visa',
    focus: 'Fokustid',
    noStudy: 'Inga studiedagar än. Den första lektionen, övningen eller fokusstunden sätter ett märke i kalendern.',
    heatmap: 'Studiedagar under de senaste 53 veckorna. Vänster och höger flyttar en vecka, upp och ner en dag.',
    sameInTable: 'Tabellen nedanför har samma siffror.',
    legend: 'En större ruta är mer:',
    dayValues: (date, xp, focus) => `${date}: ${xp} XP, ${focus} fokustid`,
    dayEmpty: (date) => `${date}: inga studier`,
    showTable: 'Visa dagarna som tabell',
    tableCaption: 'Dagar med studier, senaste först',
    date: 'Datum',
    topicsHeading: 'XP och fokustid per ämne',
    topicsHint: 'Från det senaste året. Ett prov på flera ämnen räknas för vart och ett av dem.',
    noTopics: 'Inget ämne har XP eller fokustid än.',
    strengthHeading: 'Hur stark du är i varje ämne',
    strengthHint: 'Hur stor del av ämnet du behärskar, från dina svar i övningar och prov.',
    noStrength: 'Lös en övning för att se hur stark du är i ämnet.',
    achievementsHeading: 'Utmärkelser',
    achievementsFailed: 'Dina utmärkelser kan inte visas just nu. Inget har gått förlorat.',
    unlocked: 'Upplåst',
    countOf: (current, target) => `${current} av ${target}`,
    monthHint: 'Fokusminuter för varje dag',
    lastSevenDays: 'Senaste sju dagarna',
    thisWeek: 'Den här veckan',
  },
};

export const progressMessages = (locale: Locale): ProgressMessages => MESSAGES[locale];
