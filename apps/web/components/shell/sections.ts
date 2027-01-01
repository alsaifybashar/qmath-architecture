import type { ModuleKey } from '@qmath/modules';

export type SectionKey = 'dashboard' | 'courses' | 'library' | 'exams' | 'planner' | 'tutor' | 'island' | 'inbox';

/** The app's top-level sections, in navigation order (the first four are the phone's tabs), with the module whose availability gates each; the dashboard and the library work with every module down. */
export const SECTIONS: readonly { key: SectionKey; module?: ModuleKey }[] = [
  { key: 'dashboard' },
  { key: 'courses', module: 'content' },
  // Static files: reading works with every backend down, so no module gates it (ADR-0067).
  { key: 'library' },
  { key: 'exams', module: 'exams' },
  { key: 'island', module: 'gamification' },
  { key: 'planner', module: 'planner' },
  { key: 'tutor', module: 'tutor' },
  { key: 'inbox', module: 'notifications' },
];

export function sectionHref(locale: string, key: SectionKey): string {
  return `/${locale}/${key}`;
}

/** True when `pathname` is the section's page or below it. */
export function isCurrentSection(pathname: string | null, locale: string, key: SectionKey): boolean {
  const href = sectionHref(locale, key);
  return pathname === href || (pathname?.startsWith(`${href}/`) ?? false);
}
