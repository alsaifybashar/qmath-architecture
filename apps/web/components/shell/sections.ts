import type { ModuleKey } from '@qmath/modules';

export type SectionKey = 'dashboard' | 'courses' | 'exams' | 'planner' | 'tutor' | 'city' | 'inbox';

/** The app's top-level sections, in navigation order, with the module whose availability gates each. */
export const SECTIONS: readonly { key: SectionKey; module: ModuleKey }[] = [
  { key: 'dashboard', module: 'adaptive' },
  { key: 'courses', module: 'content' },
  { key: 'exams', module: 'exams' },
  { key: 'planner', module: 'planner' },
  { key: 'tutor', module: 'tutor' },
  { key: 'city', module: 'gamification' },
  { key: 'inbox', module: 'notifications' },
];

export function sectionByKey(key: string): (typeof SECTIONS)[number] | undefined {
  return SECTIONS.find((s) => s.key === key);
}

export function sectionHref(locale: string, key: SectionKey): string {
  return `/${locale}/${key}`;
}

/** True when `pathname` is the section's page or below it. */
export function isCurrentSection(pathname: string | null, locale: string, key: SectionKey): boolean {
  const href = sectionHref(locale, key);
  return pathname === href || (pathname?.startsWith(`${href}/`) ?? false);
}
