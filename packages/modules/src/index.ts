export const MODULES = [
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

export type ModuleKey = (typeof MODULES)[number];
