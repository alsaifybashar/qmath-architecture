import type { EnvName } from '../../config/types.js';

export const QMATH_MODULES = [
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

export type QmathModule = (typeof QMATH_MODULES)[number];

/** Non-module owners of foundation resources and SSM parameters (README §14.2). */
export const PLATFORM_OWNERS = [
  'platform',
  'edge',
  'security',
  'bus',
  'observability',
  'budgets',
  'backup',
  'ops',
  'maintenance',
  'privacy',
] as const;

export type PlatformOwner = (typeof PLATFORM_OWNERS)[number];

export type Owner = QmathModule | PlatformOwner;

const OWNERS: readonly string[] = [...QMATH_MODULES, ...PLATFORM_OWNERS];
const ENVS: readonly string[] = ['dev', 'prod'];
const SEGMENT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isOwner(value: string): value is Owner {
  return OWNERS.includes(value);
}

function assertEnv(env: string): asserts env is EnvName {
  if (!ENVS.includes(env)) {
    throw new Error(`Invalid environment "${env}"; expected dev or prod`);
  }
}

function assertOwner(owner: string): asserts owner is Owner {
  if (!isOwner(owner)) {
    throw new Error(`Invalid module or owner "${owner}"`);
  }
}

function assertSegments(name: string, what: string, allowSlash: boolean): void {
  const segments = allowSlash ? name.split('/') : [name];
  if (name === '' || !segments.every((s) => SEGMENT.test(s))) {
    throw new Error(
      `Invalid ${what} "${name}"; use lower-case letters, digits and single hyphens${allowSlash ? ' (segments separated by "/")' : ''}`,
    );
  }
}

/** `qmath-{env}-{module}-{name}` (ADR-0025). */
export function resourceName(env: EnvName, module: Owner, name: string): string {
  assertEnv(env);
  assertOwner(module);
  assertSegments(name, 'resource name', false);
  return `qmath-${env}-${module}-${name}`;
}

/** `/qmath/{env}/{owner}/{name}` (README §14.2); `name` may hold `/`-separated segments. */
export function ssmParameterName(env: EnvName, owner: Owner, name: string): string {
  assertEnv(env);
  assertOwner(owner);
  assertSegments(name, 'SSM parameter name', true);
  return `/qmath/${env}/${owner}/${name}`;
}

/** The two stack ids of a module (ADR-0023): `{Module}-Data` and `{Module}-Svc`. */
export function moduleStackIds(module: QmathModule): { readonly data: string; readonly svc: string } {
  assertOwner(module);
  if (!(QMATH_MODULES as readonly string[]).includes(module)) {
    throw new Error(`"${module}" is not a business module`);
  }
  const pascal = module.charAt(0).toUpperCase() + module.slice(1);
  return { data: `${pascal}-Data`, svc: `${pascal}-Svc` };
}
