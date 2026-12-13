import type { Locale } from '../../i18n/config';

export interface CityMessages {
  heading: string;
  level: (n: number) => string;
  population: (n: number) => string;
  buildPoints: (n: number) => string;
  howToEarn: string;
  chooseBuilding: string;
  cost: (n: number) => string;
  grid: string;
  cell: (x: number, y: number, what: string | undefined) => string;
  empty: string;
  placed: (what: string) => string;
  notEnoughPoints: string;
  taken: string;
  placeFailed: string;
  loading: string;
  placeholder: string;
  retry: string;
  achievementsHeading: string;
  unlocked: (date: string) => string;
  progress: (current: number, target: number) => string;
  pointsHeading: string;
  pointsTotal: (n: number) => string;
  buildings: Record<string, string>;
  sources: Record<string, string>;
}

const MESSAGES: Record<Locale, CityMessages> = {
  en: {
    heading: 'Your city',
    level: (n) => `Level ${n}`,
    population: (n) => `Population ${n}`,
    buildPoints: (n) => `${n} build points`,
    howToEarn: 'You earn build points by completing lessons, practising exercises, passing exams and keeping your study streak.',
    chooseBuilding: 'Choose a building, then an empty plot',
    cost: (n) => `${n} points`,
    grid: 'City map',
    cell: (x, y, what) => `Plot ${x + 1}, ${y + 1}: ${what ?? 'empty'}`,
    empty: 'empty',
    placed: (what) => `${what} built.`,
    notEnoughPoints: 'Not enough build points for this building yet.',
    taken: 'That plot is taken. The map has been refreshed.',
    placeFailed: 'The building could not be placed. Try again.',
    loading: 'Loading your city…',
    placeholder: 'Your city is resting for now. Your progress is safe and will show here again soon.',
    retry: 'Try again',
    achievementsHeading: 'Achievements',
    unlocked: (date) => `Unlocked ${date}`,
    progress: (c, t) => `${c} of ${t}`,
    pointsHeading: 'Points earned',
    pointsTotal: (n) => `${n} points in total`,
    buildings: { house: 'House', park: 'Park', school: 'School', library: 'Library' },
    sources: { 'lesson.completed': 'Lessons', 'exercise.attempted': 'Exercises', 'exam.graded': 'Exams', 'planner.item.completed': 'Planner', 'study.streak.updated': 'Study streak' },
  },
  sv: {
    heading: 'Din stad',
    level: (n) => `Nivå ${n}`,
    population: (n) => `Invånare ${n}`,
    buildPoints: (n) => `${n} byggpoäng`,
    howToEarn: 'Du tjänar byggpoäng genom att slutföra lektioner, öva, klara prov och hålla din studiesvit.',
    chooseBuilding: 'Välj en byggnad och sedan en tom tomt',
    cost: (n) => `${n} poäng`,
    grid: 'Stadskarta',
    cell: (x, y, what) => `Tomt ${x + 1}, ${y + 1}: ${what ?? 'tom'}`,
    empty: 'tom',
    placed: (what) => `${what} byggd.`,
    notEnoughPoints: 'Inte tillräckligt med byggpoäng för den här byggnaden än.',
    taken: 'Tomten är upptagen. Kartan har uppdaterats.',
    placeFailed: 'Byggnaden kunde inte placeras. Försök igen.',
    loading: 'Laddar din stad…',
    placeholder: 'Din stad vilar en stund. Dina framsteg är sparade och visas här snart igen.',
    retry: 'Försök igen',
    achievementsHeading: 'Utmärkelser',
    unlocked: (date) => `Upplåst ${date}`,
    progress: (c, t) => `${c} av ${t}`,
    pointsHeading: 'Intjänade poäng',
    pointsTotal: (n) => `${n} poäng totalt`,
    buildings: { house: 'Hus', park: 'Park', school: 'Skola', library: 'Bibliotek' },
    sources: { 'lesson.completed': 'Lektioner', 'exercise.attempted': 'Övningar', 'exam.graded': 'Prov', 'planner.item.completed': 'Planering', 'study.streak.updated': 'Studiesvit' },
  },
};

export function cityMessages(locale: Locale): CityMessages {
  return MESSAGES[locale];
}
