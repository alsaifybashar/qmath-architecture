import { Tags } from 'aws-cdk-lib';
import type { IConstruct } from 'constructs';
import type { EnvName } from '../../config/types.js';
import type { Owner } from './naming.js';

export const TAG_ENV = 'qmath:env';
export const TAG_MODULE = 'qmath:module';
export const TAG_OWNER = 'qmath:owner';

export function applyDefaultTags(scope: IConstruct, env: EnvName): void {
  Tags.of(scope).add(TAG_ENV, env);
  Tags.of(scope).add(TAG_OWNER, 'platform');
}

/** Cost allocation tag for the module that owns a stack (README §13.2). */
export function applyModuleTag(scope: IConstruct, module: Owner): void {
  Tags.of(scope).add(TAG_MODULE, module);
}
