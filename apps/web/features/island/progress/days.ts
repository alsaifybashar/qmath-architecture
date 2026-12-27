import type { AdaptiveComponents, GamificationComponents } from '@qmath/contracts/api';

export type Progress = GamificationComponents['schemas']['Progress'];
export type StudyDay = Progress['days'][number];
export type MasteryList = AdaptiveComponents['schemas']['MasteryList'];
export type Metric = 'xp' | 'focusMin';

const DAY_MS = 86_400_000;
export const WEEKS = 53;

/** Dates are `YYYY-MM-DD` and counted in UTC, so that no day has 23 or 25 hours. */
export const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
/** 0 on a Monday, 6 on a Sunday. */
export const weekday = (date: string) => (new Date(date).getUTCDay() + 6) % 7;
export const monday = (date: string) => addDays(date, -weekday(date));
/** Every date from `first` to `last`. */
export const datesBetween = (first: string, last: string) => Array.from({ length: Math.round((Date.parse(last) - Date.parse(first)) / DAY_MS) + 1 }, (_, i) => addDays(first, i));
export const firstShown = (today: string) => addDays(monday(today), -7 * (WEEKS - 1));

export const byDate = (days: readonly StudyDay[]): ReadonlyMap<string, StudyDay> => new Map(days.map((d) => [d.date, d]));
export const total = (rows: readonly Pick<StudyDay, Metric>[], metric: Metric) => rows.reduce((sum, r) => sum + r[metric], 0);

/** Lowest value of each step of the heatmap: the three daily goals for XP, three session lengths for focus. */
export const STEPS: Readonly<Record<Metric, readonly number[]>> = { xp: [1, 20, 40, 70], focusMin: [1, 25, 45, 90] };
/** 0 without a value, otherwise 1 to 4. */
export const stepOf = (value: number, metric: Metric) => STEPS[metric].filter((from) => value >= from).length;

export const minutes = (n: number) => (n < 60 ? `${n} min` : n % 60 === 0 ? `${n / 60} h` : `${Math.floor(n / 60)} h ${n % 60} min`);

export const dayFormat = (locale: string, options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
  return (date: string) => format.format(new Date(date));
};
