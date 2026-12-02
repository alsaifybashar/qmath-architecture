import { Stack } from 'aws-cdk-lib';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { EnvConfig } from '../../config/types.js';
import { ssmParameterName } from './naming.js';
import { applyModuleTag } from './tags.js';

/** Smallest deployable stack of an environment; publishes the environment name for later stacks to read. */
export class ConfigStack extends Stack {
  constructor(scope: Construct, config: EnvConfig) {
    super(scope, 'Config', { description: `Qmath ${config.name} environment marker` });
    applyModuleTag(this, 'platform');
    new StringParameter(this, 'EnvironmentName', {
      parameterName: ssmParameterName(config.name, 'platform', 'environment'),
      stringValue: config.name,
      description: 'Name of this Qmath environment',
    });
  }
}
