import type { Locale } from '../../i18n/config';

export interface CityMessages {
  heading: string;
  level: string;
  population: string;
  buildPoints: string;
  howToEarn: string;
  chooseBuilding: string;
  cost: (n: number) => string;
  short: (n: number) => string;
  grid: string;
  cell: (x: number, y: number, what: string | undefined) => string;
  placed: (what: string) => string;
  taken: string;
  placeFailed: string;
  loading: string;
  placeholder: string;
  retry: string;
  achievementsHeading: string;
  unlocked: (date: string) => string;
  progress: (current: number, target: number) => string;
  pointsHeading: string;
  pointsTotal: string;
  buildings: Record<string, string>;
  sources: Record<string, string>;
  otherSource: string;
}

const MESSAGES: Record<Locale, CityMessages> = {
  en: {
    heading: 'Your city',
    level: 'Level',
    population: 'Population',
    buildPoints: 'Build points',
    howToEarn: 'You earn build points by completing lessons, practising exercises, passing exams and keeping your study streak.',
    chooseBuilding: 'Choose a building, then an empty plot',
    cost: (n) => `${n} points`,
    short: (n) => `${n} more needed`,
    grid: 'City map',
    cell: (x, y, what) => `Plot ${x + 1}, ${y + 1}: ${what ?? 'empty'}`,
    placed: (what) => `${what} built.`,
    taken: 'Your city changed. It has been refreshed.',
    placeFailed: 'The building could not be placed. Try again.',
    loading: 'Loading your city…',
    placeholder: 'Your city is resting for now. Your progress is safe and will show here again soon.',
    retry: 'Try again',
    achievementsHeading: 'Achievements',
    unlocked: (date) => `Unlocked ${date}`,
    progress: (c, t) => `${c} of ${t}`,
    pointsHeading: 'Points earned',
    pointsTotal: 'points in total',
    buildings: { house: 'House', park: 'Park', school: 'School', library: 'Library' },
    sources: { 'lesson.completed': 'Lessons', 'exercise.attempted': 'Exercises', 'exam.graded': 'Exams', 'planner.item.completed': 'Planner', 'study.streak.updated': 'Study streak', 'profile.mastery.updated': 'Strong topics', 'focus.session': 'Focus time', 'achievement.unlocked': 'Achievements' },
    otherSource: 'Other',
  },
  sv: {
    heading: 'Din stad',
    level: 'Nivå',
    population: 'Invånare',
    buildPoints: 'Byggpoäng',
    howToEarn: 'Du tjänar byggpoäng genom att slutföra lektioner, öva, klara prov och hålla din studiesvit.',
    chooseBuilding: 'Välj en byggnad och sedan en tom tomt',
    cost: (n) => `${n} poäng`,
    short: (n) => `${n} till behövs`,
    grid: 'Stadskarta',
    cell: (x, y, what) => `Tomt ${x + 1}, ${y + 1}: ${what ?? 'tom'}`,
    placed: (what) => `${what} byggd.`,
    taken: 'Din stad har ändrats. Den har uppdaterats.',
    placeFailed: 'Byggnaden kunde inte placeras. Försök igen.',
    loading: 'Laddar din stad…',
    placeholder: 'Din stad vilar en stund. Dina framsteg är sparade och visas här snart igen.',
    retry: 'Försök igen',
    achievementsHeading: 'Utmärkelser',
    unlocked: (date) => `Upplåst ${date}`,
    progress: (c, t) => `${c} av ${t}`,
    pointsHeading: 'Intjänade poäng',
    pointsTotal: 'poäng totalt',
    buildings: { house: 'Hus', park: 'Park', school: 'Skola', library: 'Bibliotek' },
    sources: { 'lesson.completed': 'Lektioner', 'exercise.attempted': 'Övningar', 'exam.graded': 'Prov', 'planner.item.completed': 'Planering', 'study.streak.updated': 'Studiesvit', 'profile.mastery.updated': 'Starka ämnen', 'focus.session': 'Fokustid', 'achievement.unlocked': 'Utmärkelser' },
    otherSource: 'Övrigt',
  },
};

export function cityMessages(locale: Locale): CityMessages {
  return MESSAGES[locale];
}
