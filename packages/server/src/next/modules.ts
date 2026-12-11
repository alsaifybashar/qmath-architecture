/** The 11 modules (README §5). The maintenance check only ever looks up these names. */
export const MODULE_NAMES = [
  'profile',
  'content',
  'exams',
  'tutor',
  'analytics',
  'adaptive',
  'planner',
  'notifications',
  'gamification',
  'billing',
  'admin',
] as const;

export type ModuleName = (typeof MODULE_NAMES)[number];

const API_PATH = /^\/api\/([a-z]+)\/v1(?:\/|$)/;

/** Returns the module a `/api/{module}/v1/...` path belongs to, or undefined for any other path. */
export function moduleFromApiPath(pathname: string): ModuleName | undefined {
  const name = API_PATH.exec(pathname)?.[1];
  return (MODULE_NAMES as readonly string[]).includes(name ?? '') ? (name as ModuleName) : undefined;
}
