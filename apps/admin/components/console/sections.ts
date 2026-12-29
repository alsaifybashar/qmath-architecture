import { ADMIN_GROUPS, hasAdminGroup, type AdminGroup } from '@qmath/authz';

export type SectionKey =
  | 'overview'
  | 'users'
  | 'gdpr'
  | 'billing'
  | 'content'
  | 'maintenance'
  | 'health'
  | 'flags'
  | 'costs'
  | 'audit';

/** Console sections in nav order, each with the roles of the admin routes it uses (api.md §4.11). */
export const SECTIONS: readonly { key: SectionKey; groups: readonly AdminGroup[] }[] = [
  { key: 'overview', groups: ADMIN_GROUPS },
  { key: 'users', groups: ['admin-support'] },
  { key: 'gdpr', groups: ['admin-support'] },
  { key: 'billing', groups: ['admin-finance'] },
  { key: 'content', groups: ['cms-editor', 'cms-reviewer'] },
  { key: 'maintenance', groups: ['admin-support'] },
  { key: 'health', groups: ['admin-support'] },
  { key: 'flags', groups: ['admin-super'] },
  { key: 'costs', groups: ['admin-super'] },
  { key: 'audit', groups: ['auditor'] },
];

export type NavGroupKey = 'overview' | 'content' | 'people' | 'money' | 'operations';

/** The sidebar groups sections by the task they serve, in nav order. Every section is in exactly one group. */
export const NAV_GROUPS: readonly { key: NavGroupKey; sections: readonly SectionKey[] }[] = [
  { key: 'overview', sections: ['overview'] },
  { key: 'content', sections: ['content'] },
  { key: 'people', sections: ['users', 'gdpr'] },
  { key: 'money', sections: ['billing', 'costs'] },
  { key: 'operations', sections: ['health', 'maintenance', 'flags', 'audit'] },
];

export const HOME_PATH = '/overview';

/** The sections an admin with these roles may open; `admin-super` sees all. The admin routes check again. */
export function visibleSections(groups: readonly AdminGroup[]): SectionKey[] {
  return SECTIONS.filter((s) => hasAdminGroup({ adminId: '', groups: [...groups] }, s.groups)).map((s) => s.key);
}

export function isSectionKey(value: string): value is SectionKey {
  return SECTIONS.some((s) => s.key === value);
}

/** The groups with only the sections this admin may open; a group left empty is dropped. */
export function groupSections(visible: readonly SectionKey[]): { key: NavGroupKey; sections: SectionKey[] }[] {
  return NAV_GROUPS.map((g) => ({ key: g.key, sections: g.sections.filter((k) => visible.includes(k)) })).filter((g) => g.sections.length > 0);
}
