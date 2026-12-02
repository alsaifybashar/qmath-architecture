export type EnvName = 'dev' | 'prod';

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

export const TAG_MODULE = 'qmath:module';
export const TAG_BACKUP = 'qmath:backup';

const SEGMENT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function assertEnv(env: string): asserts env is EnvName {
  if (env !== 'dev' && env !== 'prod') {
    throw new Error(`Invalid environment "${env}"; expected dev or prod`);
  }
}

export function assertModule(module: string): asserts module is QmathModule {
  if (!(QMATH_MODULES as readonly string[]).includes(module)) {
    throw new Error(`Invalid module "${module}"`);
  }
}

export function assertSegment(value: string, what: string): void {
  if (!SEGMENT.test(value)) {
    throw new Error(`Invalid ${what} "${value}"; use lower-case letters, digits and single hyphens`);
  }
}

/** `qmath-{env}-{module}-{name}` (ADR-0025). */
export function resourceName(env: EnvName, module: QmathModule, name: string): string {
  assertEnv(env);
  assertModule(module);
  assertSegment(name, 'resource name');
  return `qmath-${env}-${module}-${name}`;
}
