import type { Locale } from '../../i18n/config';

/** One lesson of the static search file (api.md §3). `headings` are inline Markdown. */
export interface SearchLesson {
  lessonId: string;
  courseId: string;
  title: string;
  premium: boolean;
  topics: string[];
  headings: string[];
}
export interface SearchFile {
  lessons: SearchLesson[];
}

export const searchPath = (locale: Locale) => `/content/v1/${locale}/search.json`;

const isStrings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string');

export function isSearchFile(v: unknown): v is SearchFile {
  const lessons = (v as { lessons?: unknown } | null)?.lessons;
  return (
    Array.isArray(lessons) &&
    lessons.every((l: Partial<Record<keyof SearchLesson, unknown>> | null) => l && [l.lessonId, l.courseId, l.title].every((s) => typeof s === 'string') && isStrings(l.topics) && isStrings(l.headings))
  );
}

/** Drops case and accents (é, ü) and straightens the curly apostrophes of phone keyboards, but å, ä and ö are letters of their own in Swedish, so they never match a or o. */
export const fold = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'").normalize('NFC').replace(/[^åäö]/gu, (c) => c.normalize('NFD').replace(/\p{M}/gu, ''));

/** The lessons that hold every word of the query in the title, a topic or a heading, each with only the headings that hold one. */
export function findLessons(lessons: readonly SearchLesson[], query: string): SearchLesson[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return lessons
    .filter((l) => {
      const text = fold([l.title, ...l.topics, ...l.headings].join('\n'));
      return words.every((w) => text.includes(w));
    })
    .map((l) => ({ ...l, headings: l.headings.filter((h) => words.some((w) => fold(h).includes(w))) }));
}

const nameKey = (name: string) => name.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');

/**
 * The lessons of a course that have the topic with exactly this name, in the order of the file. Premium lessons come last, and only
 * with `premium`. Topics have no ID in the file, so one renamed since it was written is not found.
 */
export function lessonsOfTopic(lessons: readonly SearchLesson[], courseId: string, topic: string, premium: boolean): SearchLesson[] {
  const found = lessons.filter((l) => l.courseId === courseId && l.topics.some((t) => nameKey(t) === nameKey(topic)));
  // isSearchFile does not check the flag, so a lesson without it counts as premium.
  const isFree = (l: SearchLesson) => l.premium === false;
  return [...found.filter(isFree), ...(premium ? found.filter((l) => !isFree(l)) : [])];
}
