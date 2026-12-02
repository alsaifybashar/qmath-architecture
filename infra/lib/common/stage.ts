import { Stage } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import type { EnvConfig } from '../../config/types.js';
import { regionalEnvironment } from './environment.js';
import { applyNagAspects } from './nag.js';
import { applyDefaultTags } from './tags.js';

/** One deployable environment. Stacks added to it are named `Qmath-{env}-{Stack}` and inherit account and region. */
export class QmathStage extends Stage {
  constructor(
    scope: Construct,
    readonly config: EnvConfig,
  ) {
    super(scope, `Qmath-${config.name}`, { env: regionalEnvironment(config) });
    applyDefaultTags(this, config.name);
    applyNagAspects(this);
  }
}
