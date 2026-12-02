import type { Environment } from 'aws-cdk-lib';
import type { EnvConfig } from '../../config/types.js';

export function regionalEnvironment(config: EnvConfig): Environment {
  return { account: config.account, region: config.region };
}

/** Edge stacks (certificates, CLOUDFRONT-scope WAF, CloudFront Functions) live in us-east-1. */
export function edgeEnvironment(config: EnvConfig): Environment {
  return { account: config.account, region: config.edgeRegion };
}
