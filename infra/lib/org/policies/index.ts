import { readFileSync } from 'node:fs';
import { ORGANIZATION_ID } from '../../../config/accounts.js';

export { ORGANIZATION_ID };

// CDK bootstrap qualifier (README §10: cdk-qmath-* roles); must match
// @aws-cdk/core:bootstrapQualifier in infra/cdk.json. Substituted for ${CDK_QUALIFIER} in the policy files.
export const CDK_QUALIFIER = 'qmath';

// ADR-0002: SCPs and the RCP are tested in the Dev OU before Prod. 'dev' (the default) attaches
// every policy to Dev only; 'all' attaches to every OU in each policy's target list.
export type RolloutStage = 'dev' | 'all';
export const DEFAULT_ROLLOUT_STAGE: RolloutStage = 'dev';

export type PolicyType = 'SERVICE_CONTROL_POLICY' | 'RESOURCE_CONTROL_POLICY' | 'TAG_POLICY';
export type OuKey = 'security' | 'workloads' | 'dev' | 'prod' | 'tooling' | 'recovery' | 'suspended';

export interface OuDefinition {
  readonly key: OuKey;
  readonly name: string;
  readonly parent?: OuKey;
}

export interface PolicyDefinition {
  readonly name: string;
  readonly file: string;
  readonly type: PolicyType;
  readonly description: string;
  readonly targets: readonly OuKey[];
}

export interface PolicyStatement {
  Sid?: string;
  Effect: string;
  Principal?: unknown;
  Action?: string | string[];
  NotAction?: string | string[];
  Resource?: string | string[];
  NotResource?: string | string[];
  Condition?: Record<string, Record<string, string | string[]>>;
}

export interface PolicyDocument {
  Version: string;
  Statement: PolicyStatement[];
}

// Parents precede children so a stack can create them in order.
export const ORGANIZATIONAL_UNITS: readonly OuDefinition[] = [
  { key: 'security', name: 'Security' },
  { key: 'workloads', name: 'Workloads' },
  { key: 'dev', name: 'Dev', parent: 'workloads' },
  { key: 'prod', name: 'Prod', parent: 'workloads' },
  { key: 'tooling', name: 'Tooling', parent: 'workloads' },
  { key: 'recovery', name: 'Recovery' },
  { key: 'suspended', name: 'Suspended' },
];

// SCPs and tag policies are attached to leaf OUs, not to Workloads, so a policy can be
// rolled out to Dev first (ADR-0002) without touching Prod. AWS allows 5 SCPs per
// target including FullAWSAccess, so each active OU carries at most 4 of ours.
const ACTIVE_OUS: readonly OuKey[] = ['security', 'dev', 'prod', 'tooling', 'recovery'];

// Accounts must never sit directly in Workloads or the root. As a backstop, the two baseline
// SCPs also attach to Workloads at stage 'all'; inherited SCPs do not count toward a leaf's quota.
const ACTIVE_OUS_AND_WORKLOADS: readonly OuKey[] = ['workloads', ...ACTIVE_OUS];

export const POLICIES: readonly PolicyDefinition[] = [
  {
    name: 'qmath-scp-region-lock',
    file: 'scp-region-lock.json',
    type: 'SERVICE_CONTROL_POLICY',
    description:
      'EU residency (ADR-0002): eu-north-1 plus the EU Bedrock destination regions; us-east-1 for edge artifacts only.',
    targets: ACTIVE_OUS_AND_WORKLOADS,
  },
  {
    name: 'qmath-scp-bedrock-eu-only',
    file: 'scp-bedrock-eu-only.json',
    type: 'SERVICE_CONTROL_POLICY',
    description: 'Bedrock invoke allow-list: eu.* inference profiles only (ADR-0002, ADR-0035); no API keys.',
    targets: ACTIVE_OUS,
  },
  {
    name: 'qmath-scp-deny-leave-org',
    file: 'scp-deny-leave-org.json',
    type: 'SERVICE_CONTROL_POLICY',
    description: 'Member accounts cannot leave the organization (ADR-0001).',
    targets: ACTIVE_OUS_AND_WORKLOADS,
  },
  {
    name: 'qmath-scp-protect-security-baseline',
    file: 'scp-protect-security-baseline.json',
    type: 'SERVICE_CONTROL_POLICY',
    description: 'Deny stopping or weakening CloudTrail, GuardDuty, Config, Security Hub and Access Analyzer.',
    targets: ACTIVE_OUS,
  },
  {
    name: 'qmath-scp-deny-all-suspended',
    file: 'scp-deny-all-suspended.json',
    type: 'SERVICE_CONTROL_POLICY',
    description: 'Deny every action in suspended accounts.',
    targets: ['suspended'],
  },
  {
    name: 'qmath-rcp-data-perimeter',
    file: 'rcp-data-perimeter.json',
    type: 'RESOURCE_CONTROL_POLICY',
    description:
      'S3, KMS, SQS, Secrets Manager and STS reachable only by org principals or AWS services, over TLS (ADR-0002, ADR-0038).',
    targets: [...ACTIVE_OUS, 'suspended'],
  },
  {
    name: 'qmath-tag-policy',
    file: 'tag-policy-qmath.json',
    type: 'TAG_POLICY',
    description: 'Allowed values for the qmath:env, qmath:module, qmath:owner and qmath:data-class cost-allocation tags.',
    targets: ACTIVE_OUS,
  },
];

const ORG_ID_PATTERN = /^o-[a-z0-9]{10,32}$/;
const QUALIFIER_PATTERN = /^[a-z0-9]{3,10}$/;

export function parseRolloutStage(value: unknown): RolloutStage {
  if (value === undefined || value === null || value === '') return DEFAULT_ROLLOUT_STAGE;
  if (value === 'dev' || value === 'all') return value;
  throw new Error(`Invalid orgPolicyStage "${String(value)}": expected "dev" or "all"`);
}

export function targetsForStage(definition: PolicyDefinition, stage: RolloutStage): readonly OuKey[] {
  return stage === 'all' ? definition.targets : definition.targets.filter((key) => key === 'dev');
}

export function loadPolicyDocument(
  definition: PolicyDefinition,
  organizationId: string = ORGANIZATION_ID,
  qualifier: string = CDK_QUALIFIER,
): PolicyDocument {
  if (!ORG_ID_PATTERN.test(organizationId)) {
    throw new Error(`Invalid organization ID: ${organizationId}`);
  }
  if (!QUALIFIER_PATTERN.test(qualifier)) {
    throw new Error(`Invalid CDK qualifier: ${qualifier}`);
  }
  const raw = readFileSync(new URL(definition.file, import.meta.url), 'utf8');
  return JSON.parse(
    raw.replaceAll('${ORG_ID}', organizationId).replaceAll('${CDK_QUALIFIER}', qualifier),
  ) as PolicyDocument;
}

export function loadPolicyDocumentsOfType(
  type: PolicyType,
  organizationId: string = ORGANIZATION_ID,
): { readonly definition: PolicyDefinition; readonly document: PolicyDocument }[] {
  return POLICIES.filter((p) => p.type === type).map((definition) => ({
    definition,
    document: loadPolicyDocument(definition, organizationId),
  }));
}
