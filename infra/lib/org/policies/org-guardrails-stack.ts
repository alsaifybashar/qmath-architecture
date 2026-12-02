import * as cdk from 'aws-cdk-lib';
import * as organizations from 'aws-cdk-lib/aws-organizations';
import type { Construct } from 'constructs';
import {
  DEFAULT_ROLLOUT_STAGE,
  ORGANIZATIONAL_UNITS,
  POLICIES,
  loadPolicyDocument,
  targetsForStage,
  type OuKey,
  type RolloutStage,
} from './index.js';

const pascal = (value: string): string =>
  value
    .split(/[^a-zA-Z0-9]+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

export interface OrgGuardrailsStackProps extends cdk.StackProps {
  readonly rolloutStage?: RolloutStage;
}

export class OrgGuardrailsStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: OrgGuardrailsStackProps = {}) {
    const { rolloutStage = DEFAULT_ROLLOUT_STAGE, ...stackProps } = props;
    super(scope, id, { ...stackProps, terminationProtection: true });

    const rootId = new cdk.CfnParameter(this, 'OrganizationRootId', {
      type: 'String',
      description: 'ID of the organization root (r-xxxx); the parent of the top-level OUs.',
      allowedPattern: '^r-[0-9a-z]{4,32}$',
    });

    const ous = new Map<OuKey, organizations.CfnOrganizationalUnit>();
    for (const definition of ORGANIZATIONAL_UNITS) {
      const parent = definition.parent ? ous.get(definition.parent) : undefined;
      const ou = new organizations.CfnOrganizationalUnit(this, `Ou${pascal(definition.key)}`, {
        name: definition.name,
        parentId: parent ? parent.ref : rootId.valueAsString,
      });
      ou.applyRemovalPolicy(cdk.RemovalPolicy.RETAIN);
      ous.set(definition.key, ou);
    }

    for (const definition of POLICIES) {
      const targetIds = targetsForStage(definition, rolloutStage).map((key) => {
        const ou = ous.get(key);
        if (!ou) throw new Error(`Unknown OU ${key} for ${definition.name}`);
        return ou.ref;
      });
      const policy = new organizations.CfnPolicy(this, `Policy${pascal(definition.name)}`, {
        name: definition.name,
        type: definition.type,
        description: definition.description,
        content: loadPolicyDocument(definition),
        ...(targetIds.length > 0 ? { targetIds } : {}),
      });
      policy.applyRemovalPolicy(cdk.RemovalPolicy.RETAIN);
    }
  }
}
