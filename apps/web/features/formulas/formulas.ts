import type { Locale } from '../../i18n/config';
import { courseHref } from '../lessons/bundles';

/** The static formula sheet of a course (api.md §3): the formulas of its free lessons, in lesson order. */
export interface FormulaSheet {
  title: string;
  /** `markdown` holds only the lesson's `:::formula` blocks. */
  lessons: { lessonId: string; title: string; markdown: string }[];
  /** Premium lessons have more. */
  premiumFormulas: boolean;
}

export const formulasPath = (locale: Locale, courseId: string) => `/content/v1/${locale}/courses/${encodeURIComponent(courseId)}/formulas.json`;
export const formulasHref = (locale: Locale, courseId: string) => `${courseHref(locale, courseId)}/formulas`;

export function isFormulaSheet(v: unknown): v is FormulaSheet {
  const sheet = v as Partial<Record<keyof FormulaSheet, unknown>> | null;
  return (
    typeof sheet?.title === 'string' &&
    Array.isArray(sheet.lessons) &&
    sheet.lessons.every((l: Record<string, unknown> | null) => l && [l['lessonId'], l['title'], l['markdown']].every((s) => typeof s === 'string'))
  );
}
