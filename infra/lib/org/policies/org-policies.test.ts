import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluateDenyPolicies, type RequestContext } from './evaluate.js';
import {
  ORGANIZATIONAL_UNITS,
  ORGANIZATION_ID,
  POLICIES,
  loadPolicyDocument,
  parseRolloutStage,
  targetsForStage,
  type PolicyDefinition,
  type PolicyDocument,
} from './index.js';

const ACCOUNT = '111122223333';
const OTHER_ORG = 'o-ffffffffff';

const definition = (name: string): PolicyDefinition => {
  const found = POLICIES.find((p) => p.name === name);
  if (!found) throw new Error(`no policy ${name}`);
  return found;
};
const load = (name: string): PolicyDocument => loadPolicyDocument(definition(name));
const regionLock = { 'region-lock': load('qmath-scp-region-lock') };
const bedrock = { 'bedrock-eu-only': load('qmath-scp-bedrock-eu-only') };
const baseline = { baseline: load('qmath-scp-protect-security-baseline') };
const perimeter = { perimeter: load('qmath-rcp-data-perimeter') };

const EXEC_ROLE = `arn:aws:iam::${ACCOUNT}:role/cdk-hnb659fds-cfn-exec-role-${ACCOUNT}-eu-north-1`;

const inRegion = (aws: string, extra: RequestContext = {}): RequestContext => ({
  'aws:RequestedRegion': aws,
  'aws:PrincipalArn': `arn:aws:iam::${ACCOUNT}:role/qmath-dev-tutor-handler`,
  ...extra,
});
const profile = (id: string, region = 'eu-north-1') =>
  `arn:aws:bedrock:${region}:${ACCOUNT}:inference-profile/${id}`;

describe('org policy files', () => {
  it.each(POLICIES.map((p) => [p.name, p] as const))('%s is valid, minimal-size JSON', (_name, def) => {
    const doc = loadPolicyDocument(def);
    const minified = JSON.stringify(doc);
    expect(minified.replaceAll(/\$\{aws:[A-Za-z]+\}/g, '')).not.toContain('${');
    expect(minified.length).toBeLessThanOrEqual(def.type === 'TAG_POLICY' ? 10000 : 5120);
  });

  it.each(POLICIES.filter((p) => p.type !== 'TAG_POLICY').map((p) => [p.name, p] as const))(
    '%s contains only Deny statements with unique Sids',
    (_name, def) => {
      const doc = loadPolicyDocument(def);
      expect(doc.Version).toBe('2012-10-17');
      const sids = doc.Statement.map((s) => s.Sid);
      expect(sids.every((s) => typeof s === 'string' && s.length > 0)).toBe(true);
      expect(new Set(sids).size).toBe(sids.length);
      for (const statement of doc.Statement) {
        expect(statement.Effect).toBe('Deny');
      }
    },
  );

  it('SCPs have no Principal; RCPs use Principal "*" and no NotAction/NotResource', () => {
    for (const def of POLICIES.filter((p) => p.type === 'SERVICE_CONTROL_POLICY')) {
      for (const s of loadPolicyDocument(def).Statement) expect(s.Principal).toBeUndefined();
    }
    for (const def of POLICIES.filter((p) => p.type === 'RESOURCE_CONTROL_POLICY')) {
      for (const s of loadPolicyDocument(def).Statement) {
        expect(s.Principal).toBe('*');
        expect(s.NotAction).toBeUndefined();
        expect(s.NotResource).toBeUndefined();
      }
    }
  });

  it('substitutes the organization ID into the RCP and rejects malformed IDs', () => {
    expect(JSON.stringify(load('qmath-rcp-data-perimeter'))).toContain(ORGANIZATION_ID);
    expect(JSON.stringify(loadPolicyDocument(definition('qmath-rcp-data-perimeter'), OTHER_ORG))).toContain(OTHER_ORG);
    expect(() => loadPolicyDocument(definition('qmath-rcp-data-perimeter'), 'not-an-org')).toThrow(/Invalid organization ID/);
  });
});

describe('OU layout and attachments', () => {
  it('defines the README §3.2 OUs, with Dev/Prod/Tooling under Workloads', () => {
    const paths = ORGANIZATIONAL_UNITS.map((ou) => {
      const parent = ORGANIZATIONAL_UNITS.find((p) => p.key === ou.parent);
      return parent ? `${parent.name}/${ou.name}` : ou.name;
    });
    expect(paths.sort()).toEqual(
      ['Recovery', 'Security', 'Suspended', 'Workloads', 'Workloads/Dev', 'Workloads/Prod', 'Workloads/Tooling'].sort(),
    );
    ORGANIZATIONAL_UNITS.forEach((ou, i) => {
      if (ou.parent) expect(ORGANIZATIONAL_UNITS.findIndex((p) => p.key === ou.parent)).toBeLessThan(i);
    });
  });

  it('attaches the guardrails to every account OU and respects the 5-SCPs-per-target quota', () => {
    for (const key of ['security', 'dev', 'prod', 'tooling', 'recovery'] as const) {
      for (const name of [
        'qmath-scp-region-lock',
        'qmath-scp-bedrock-eu-only',
        'qmath-scp-deny-leave-org',
        'qmath-scp-protect-security-baseline',
        'qmath-rcp-data-perimeter',
        'qmath-tag-policy',
      ]) {
        expect(definition(name).targets).toContain(key);
      }
    }
    expect(definition('qmath-scp-deny-all-suspended').targets).toEqual(['suspended']);
    for (const name of ['qmath-scp-region-lock', 'qmath-scp-deny-leave-org']) {
      expect(definition(name).targets, name).toContain('workloads');
    }
    for (const ou of ORGANIZATIONAL_UNITS) {
      const scps = POLICIES.filter((p) => p.type === 'SERVICE_CONTROL_POLICY' && p.targets.includes(ou.key));
      const rcps = POLICIES.filter((p) => p.type === 'RESOURCE_CONTROL_POLICY' && p.targets.includes(ou.key));
      expect(scps.length).toBeLessThanOrEqual(4);
      expect(rcps.length).toBeLessThanOrEqual(4);
    }
  });
});

describe('rollout stage (ADR-0002: Dev first)', () => {
  it('defaults to dev and rejects unknown stages', () => {
    expect(parseRolloutStage(undefined)).toBe('dev');
    expect(parseRolloutStage('')).toBe('dev');
    expect(parseRolloutStage('dev')).toBe('dev');
    expect(parseRolloutStage('all')).toBe('all');
    expect(() => parseRolloutStage('prod')).toThrow(/orgPolicyStage/);
  });

  it('attaches every policy to the Dev OU only at stage dev', () => {
    for (const def of POLICIES) {
      const targets = targetsForStage(def, 'dev');
      expect(targets.every((k) => k === 'dev'), def.name).toBe(true);
    }
    expect(targetsForStage(definition('qmath-rcp-data-perimeter'), 'dev')).toEqual(['dev']);
    expect(targetsForStage(definition('qmath-scp-deny-all-suspended'), 'dev')).toEqual([]);
  });

  it('attaches to the full target list at stage all', () => {
    for (const def of POLICIES) expect(targetsForStage(def, 'all')).toEqual(def.targets);
    expect(targetsForStage(definition('qmath-scp-region-lock'), 'all')).toEqual(
      expect.arrayContaining(['security', 'dev', 'prod', 'tooling', 'recovery']),
    );
  });
});

describe('scp-region-lock', () => {
  it.each(['us-west-2', 'eu-west-2', 'ap-northeast-1', 'eu-central-2', 'me-south-1'])(
    'denies regional services in %s',
    (region) => {
      for (const action of ['ec2:RunInstances', 'dynamodb:CreateTable', 'lambda:CreateFunction', 's3:CreateBucket']) {
        const verdict = evaluateDenyPolicies(regionLock, { action, context: inRegion(region) });
        expect(verdict.allowed, `${action} in ${region}`).toBe(false);
      }
    },
  );

  it('denies Bedrock inference in a non-EU region and in us-east-1', () => {
    for (const region of ['us-west-2', 'us-east-1', 'eu-west-2']) {
      const verdict = evaluateDenyPolicies(regionLock, {
        action: 'bedrock:InvokeModel',
        resource: profile('eu.anthropic.claude-haiku', region),
        context: inRegion(region),
      });
      expect(verdict.allowed, region).toBe(false);
    }
  });

  it('allows regional services in eu-north-1', () => {
    for (const action of ['dynamodb:CreateTable', 'lambda:InvokeFunction', 'bedrock:InvokeModel', 's3:PutObject']) {
      expect(evaluateDenyPolicies(regionLock, { action, context: inRegion('eu-north-1') }).allowed, action).toBe(true);
    }
  });

  it('allows Bedrock inference, and nothing else, in the five other EU destination regions', () => {
    for (const region of ['eu-central-1', 'eu-south-1', 'eu-south-2', 'eu-west-1', 'eu-west-3']) {
      for (const action of ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream', 'bedrock:Converse', 'bedrock:ConverseStream', 'bedrock:ApplyGuardrail']) {
        expect(evaluateDenyPolicies(regionLock, { action, context: inRegion(region) }).allowed, `${action} ${region}`).toBe(true);
      }
      for (const action of ['dynamodb:PutItem', 's3:PutObject', 'lambda:CreateFunction', 'bedrock:CreateGuardrail']) {
        expect(evaluateDenyPolicies(regionLock, { action, context: inRegion(region) }).allowed, `${action} ${region}`).toBe(false);
      }
    }
  });

  it('keeps global services usable from any region endpoint', () => {
    for (const region of ['us-east-1', 'eu-west-1', 'us-west-2']) {
      for (const action of ['iam:CreateRole', 'sts:AssumeRole', 'organizations:ListAccounts', 'route53:ChangeResourceRecordSets']) {
        expect(evaluateDenyPolicies(regionLock, { action, context: inRegion(region) }).allowed, `${action} ${region}`).toBe(true);
      }
    }
  });

  it('denies KMS in us-east-1 and limits SSM PutParameter to CDK bootstrap parameters', () => {
    for (const action of ['kms:CreateKey', 'kms:Encrypt']) {
      expect(evaluateDenyPolicies(regionLock, { action, context: inRegion('us-east-1') }).allowed, action).toBe(false);
    }
    const put = (name: string) => ({
      action: 'ssm:PutParameter',
      resource: `arn:aws:ssm:us-east-1:${ACCOUNT}:parameter${name}`,
      context: inRegion('us-east-1'),
    });
    expect(evaluateDenyPolicies(regionLock, put('/cdk-bootstrap/hnb659fds/version')).allowed).toBe(true);
    expect(evaluateDenyPolicies(regionLock, put('/cdk/exports/Stack/Ref')).allowed).toBe(false);
    expect(evaluateDenyPolicies(regionLock, put('/qmath/dev/data/blob')).allowed).toBe(false);
    expect(evaluateDenyPolicies(regionLock, put('/cdk-bootstrap/other/version')).allowed).toBe(false);
  });

  it('limits us-east-1 to edge artifacts', () => {
    for (const action of ['acm:RequestCertificate', 'wafv2:CreateWebACL', 'cloudformation:CreateStack', 'cloudfront:CreateDistribution']) {
      expect(evaluateDenyPolicies(regionLock, { action, context: inRegion('us-east-1') }).allowed, action).toBe(true);
    }
    for (const action of ['dynamodb:CreateTable', 'lambda:CreateFunction', 'ec2:RunInstances', 'sqs:CreateQueue', 'secretsmanager:CreateSecret']) {
      expect(evaluateDenyPolicies(regionLock, { action, context: inRegion('us-east-1') }).allowed, action).toBe(false);
    }
  });

  it('blocks S3 data writes in us-east-1 except to CDK bootstrap buckets', () => {
    const put = (bucket: string) => ({
      action: 's3:PutObject',
      resource: `arn:aws:s3:::${bucket}/key`,
      context: inRegion('us-east-1', { 'aws:PrincipalAccount': ACCOUNT, 'aws:ResourceAccount': ACCOUNT }),
    });
    expect(evaluateDenyPolicies(regionLock, put('qmath-prod-student-data')).allowed).toBe(false);
    expect(evaluateDenyPolicies(regionLock, { ...put('x'), action: 's3:CreateBucket', resource: 'arn:aws:s3:::qmath-data' }).allowed).toBe(false);
    expect(evaluateDenyPolicies(regionLock, put('cdk-hnb659fds-assets-111122223333-us-east-1')).allowed).toBe(true);
  });

  it('grants no principal-name exemption: even OrganizationAccountAccessRole is denied in us-east-1', () => {
    const lookalike = `arn:aws:iam::${ACCOUNT}:role/OrganizationAccountAccessRole`;
    for (const region of ['us-east-1', 'us-west-2']) {
      const verdict = evaluateDenyPolicies(regionLock, {
        action: 'lambda:UpdateFunctionCode',
        context: inRegion(region, { 'aws:PrincipalArn': lookalike }),
      });
      expect(verdict.allowed, region).toBe(false);
    }
    expect(JSON.stringify(load('qmath-scp-region-lock'))).not.toContain('PrincipalArn');
  });

  it('allows GuardDuty in us-east-1 (security doc §2 requires it there)', () => {
    for (const action of ['guardduty:CreateDetector', 'guardduty:UpdateDetector']) {
      expect(evaluateDenyPolicies(regionLock, { action, context: inRegion('us-east-1') }).allowed, action).toBe(true);
    }
    expect(evaluateDenyPolicies(regionLock, { action: 'guardduty:CreateDetector', context: inRegion('us-west-2') }).allowed).toBe(false);
  });

  it('limits ECR in us-east-1 to the CDK bootstrap container-assets repository', () => {
    const repo = (name: string) => ({
      action: 'ecr:CreateRepository',
      resource: `arn:aws:ecr:us-east-1:${ACCOUNT}:repository/${name}`,
      context: inRegion('us-east-1'),
    });
    expect(evaluateDenyPolicies(regionLock, repo(`cdk-hnb659fds-container-assets-${ACCOUNT}-us-east-1`)).allowed).toBe(true);
    expect(evaluateDenyPolicies(regionLock, repo('qmath-images')).allowed).toBe(false);
    expect(evaluateDenyPolicies(regionLock, repo('cdk-evil-container-assets-1')).allowed).toBe(false);
    expect(evaluateDenyPolicies(regionLock, { ...repo('x'), resource: `arn:aws:ecr:eu-north-1:${ACCOUNT}:repository/qmath`, context: inRegion('eu-north-1') }).allowed).toBe(true);
  });

  it('limits SNS in us-east-1 to qmath-edge-* topics and denies EventBridge there', () => {
    const topic = (name: string) => ({
      action: 'sns:CreateTopic',
      resource: `arn:aws:sns:us-east-1:${ACCOUNT}:${name}`,
      context: inRegion('us-east-1'),
    });
    expect(evaluateDenyPolicies(regionLock, topic('qmath-edge-alarms')).allowed).toBe(true);
    expect(evaluateDenyPolicies(regionLock, topic('student-notifications')).allowed).toBe(false);
    expect(evaluateDenyPolicies(regionLock, { action: 'events:PutRule', context: inRegion('us-east-1') }).allowed).toBe(false);
  });

  it('rejects look-alike cdk buckets for S3 data in us-east-1', () => {
    for (const bucket of ['cdk-evil', 'cdk-hnb659fds-other-1', 'cdk-hnb659fds-assets-exfil', 'cdk-hnb659fds-assets-111122223333']) {
      const verdict = evaluateDenyPolicies(regionLock, {
        action: 's3:PutObject',
        resource: `arn:aws:s3:::${bucket}/key`,
        context: inRegion('us-east-1', { 'aws:PrincipalAccount': ACCOUNT, 'aws:ResourceAccount': ACCOUNT }),
      });
      expect(verdict.allowed, bucket).toBe(false);
    }
    const create = evaluateDenyPolicies(regionLock, {
      action: 's3:CreateBucket',
      resource: 'arn:aws:s3:::cdk-hnb659fds-assets-exfil',
      context: inRegion('us-east-1', { 'aws:PrincipalAccount': ACCOUNT, 'aws:ResourceAccount': ACCOUNT }),
    });
    expect(create.allowed).toBe(false);
  });

  it('denies writes and replication to another account\'s bucket even if it is named like the CDK assets bucket', () => {
    const bucket = 'cdk-hnb659fds-assets-222222222222-us-east-1';
    const request = (action: string, resource: string, resourceAccount: string) => ({
      action,
      resource,
      context: inRegion('us-east-1', { 'aws:PrincipalAccount': ACCOUNT, 'aws:ResourceAccount': resourceAccount }),
    });
    for (const action of ['s3:PutObject', 's3:ReplicateObject']) {
      const foreign = evaluateDenyPolicies(regionLock, request(action, `arn:aws:s3:::${bucket}/key`, '222222222222'));
      expect(foreign.allowed, action).toBe(false);
      expect(foreign.deniedBy, action).toEqual(['region-lock/UsEast1NoS3WritesToForeignAccounts']);
    }
    const foreignCreate = evaluateDenyPolicies(regionLock, request('s3:PutBucketReplication', `arn:aws:s3:::${bucket}`, '222222222222'));
    expect(foreignCreate.allowed).toBe(false);
    expect(evaluateDenyPolicies(regionLock, request('s3:PutObject', `arn:aws:s3:::cdk-hnb659fds-assets-${ACCOUNT}-us-east-1/key`, ACCOUNT)).allowed).toBe(true);
  });

  it('does not block CDK bootstrap bucket creation when the request carries no aws:ResourceAccount', () => {
    const bucket = `arn:aws:s3:::cdk-hnb659fds-assets-${ACCOUNT}-us-east-1`;
    const verdict = evaluateDenyPolicies(regionLock, {
      action: 's3:CreateBucket',
      resource: bucket,
      context: inRegion('us-east-1', { 'aws:PrincipalAccount': ACCOUNT }),
    });
    expect(verdict.allowed).toBe(true);
  });

  it('denies S3 replication in us-east-1 to non-CDK buckets', () => {
    for (const action of ['s3:ReplicateObject', 's3:PutBucketReplication']) {
      const verdict = evaluateDenyPolicies(regionLock, {
        action,
        resource: 'arn:aws:s3:::qmath-prod-student-data',
        context: inRegion('us-east-1', { 'aws:PrincipalAccount': ACCOUNT, 'aws:ResourceAccount': ACCOUNT }),
      });
      expect(verdict.allowed, action).toBe(false);
    }
  });
});

describe('scp-bedrock-eu-only', () => {
  const invoke = (resource: string, action = 'bedrock:InvokeModel') =>
    evaluateDenyPolicies(bedrock, { action, resource, context: inRegion('eu-north-1') });

  it.each(['global.anthropic.claude-sonnet-5', 'us.anthropic.claude-sonnet-5', 'apac.anthropic.claude-sonnet-5', 'us-gov.anthropic.claude-sonnet-5'])(
    'denies the non-EU profile %s for every invoke and converse action',
    (id) => {
      for (const action of ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream', 'bedrock:Converse', 'bedrock:ConverseStream']) {
        const verdict = invoke(profile(id), action);
        expect(verdict.allowed, `${action} ${id}`).toBe(false);
        expect(verdict.deniedBy.some((d) => d.endsWith('/DenyNonEuInferenceProfiles'))).toBe(true);
      }
    },
  );

  it('denies a profile with an unknown prefix through the allow-list', () => {
    const verdict = invoke(profile('au.anthropic.claude-sonnet-5'));
    expect(verdict.allowed).toBe(false);
    expect(verdict.deniedBy).toEqual(['bedrock-eu-only/DenyBedrockInvokeUnlessEuProfileOrModel']);
  });

  it('does not deny Bedrock Agents or Flows invocations (only InvokeModel* is scoped to model resources)', () => {
    for (const action of ['bedrock:InvokeAgent', 'bedrock:InvokeFlow', 'bedrock:InvokeInlineAgent']) {
      const verdict = invoke(`arn:aws:bedrock:eu-north-1:${ACCOUNT}:agent-alias/AGENT123/ALIAS123`, action);
      expect(verdict.allowed, action).toBe(true);
    }
  });

  it('allows eu.* profiles, application inference profiles and foundation models', () => {
    expect(invoke(profile('eu.anthropic.claude-sonnet-5')).allowed).toBe(true);
    expect(invoke(`arn:aws:bedrock:eu-north-1:${ACCOUNT}:application-inference-profile/abc123`, 'bedrock:Converse').allowed).toBe(true);
    expect(invoke('arn:aws:bedrock:eu-west-1::foundation-model/anthropic.claude-sonnet-5').allowed).toBe(true);
  });

  describe('application inference profiles cannot be copied from non-EU system profiles', () => {
    const create = (source: string) => invoke(source, 'bedrock:CreateInferenceProfile');

    it.each(['global', 'us', 'apac', 'us-gov'])('denies CreateInferenceProfile copying from %s.*', (prefix) => {
      const verdict = create(profile(`${prefix}.anthropic.claude-sonnet-5`));
      expect(verdict.allowed).toBe(false);
      expect(verdict.deniedBy.some((d) => d.endsWith('/DenyNonEuInferenceProfiles'))).toBe(true);
    });

    it('denies a copy source with an unknown prefix', () => {
      expect(create(profile('au.anthropic.claude-sonnet-5')).allowed).toBe(false);
    });

    it('allows CreateInferenceProfile from an eu.* profile and creating the application profile', () => {
      expect(create(profile('eu.anthropic.claude-sonnet-5')).allowed).toBe(true);
      expect(create(`arn:aws:bedrock:eu-north-1:${ACCOUNT}:application-inference-profile/abc123`).allowed).toBe(true);
    });
  });

  it('denies Bedrock API keys', () => {
    for (const action of ['bedrock:CreateServiceSpecificCredential', 'iam:CreateServiceSpecificCredential', 'bedrock:CallWithBearerToken']) {
      expect(evaluateDenyPolicies(bedrock, { action }).allowed, action).toBe(false);
    }
  });

  it('does not touch unrelated Bedrock actions', () => {
    expect(evaluateDenyPolicies(bedrock, { action: 'bedrock:ApplyGuardrail', resource: `arn:aws:bedrock:eu-north-1:${ACCOUNT}:guardrail/g1` }).allowed).toBe(true);
    expect(evaluateDenyPolicies(bedrock, { action: 'bedrock:ListFoundationModels' }).allowed).toBe(true);
  });

  it('a non-eu profile is denied by the combined SCP set even in an allowed region', () => {
    const combined = { ...regionLock, ...bedrock };
    const verdict = evaluateDenyPolicies(combined, {
      action: 'bedrock:InvokeModel',
      resource: profile('global.anthropic.claude-sonnet-5'),
      context: inRegion('eu-north-1'),
    });
    expect(verdict.allowed).toBe(false);
    const ok = evaluateDenyPolicies(combined, {
      action: 'bedrock:InvokeModel',
      resource: profile('eu.anthropic.claude-sonnet-5'),
      context: inRegion('eu-north-1'),
    });
    expect(ok.allowed).toBe(true);
  });
});

describe('scp-deny-leave-org and scp-protect-security-baseline', () => {
  it('denies leaving the organization', () => {
    const verdict = evaluateDenyPolicies({ leave: load('qmath-scp-deny-leave-org') }, { action: 'organizations:LeaveOrganization' });
    expect(verdict.allowed).toBe(false);
  });

  const PRINCIPALS = {
    admin: `arn:aws:iam::${ACCOUNT}:role/Admin`,
    developer: `arn:aws:iam::${ACCOUNT}:role/Developer`,
    execRole: EXEC_ROLE,
    securityExecRole: `arn:aws:iam::222222222222:role/cdk-hnb659fds-cfn-exec-role-222222222222-eu-north-1`,
    breakGlass: `arn:aws:iam::${ACCOUNT}:role/BreakGlassAdmin`,
  };
  const as = (action: string, arn: string) => evaluateDenyPolicies(baseline, { action, context: { 'aws:PrincipalArn': arn } });

  it.each([
    'cloudtrail:StopLogging',
    'cloudtrail:DeleteTrail',
    'cloudtrail:DeleteEventDataStore',
    'guardduty:DeleteDetector',
    'guardduty:DisassociateFromAdministratorAccount',
    'guardduty:DisassociateMembers',
    'guardduty:DeleteMembers',
    'guardduty:StopMonitoringMembers',
    'guardduty:DeletePublishingDestination',
    'config:StopConfigurationRecorder',
    'config:DeleteConfigurationRecorder',
    'securityhub:DisableSecurityHub',
    'access-analyzer:DeleteAnalyzer',
  ])('denies %s for every principal, including the CDK exec role and break-glass', (action) => {
    for (const [name, arn] of Object.entries(PRINCIPALS)) {
      expect(as(action, arn).allowed, `${action} ${name}`).toBe(false);
    }
  });

  it.each([
    'cloudtrail:UpdateTrail',
    'cloudtrail:PutEventSelectors',
    'cloudtrail:PutInsightSelectors',
    'guardduty:UpdateDetector',
    'guardduty:UpdateMemberDetectors',
    'guardduty:UpdateOrganizationConfiguration',
    'guardduty:CreateFilter',
    'guardduty:UpdateFilter',
    'guardduty:CreateIPSet',
    'guardduty:UpdateIPSet',
  ])('denies %s to ordinary principals but allows the CDK exec role and break-glass', (action) => {
    expect(as(action, PRINCIPALS.admin).allowed, `${action} Admin`).toBe(false);
    expect(as(action, PRINCIPALS.developer).allowed, `${action} Developer`).toBe(false);
    expect(as(action, PRINCIPALS.execRole).allowed, `${action} exec role`).toBe(true);
    expect(as(action, PRINCIPALS.securityExecRole).allowed, `${action} security exec role`).toBe(true);
    expect(as(action, PRINCIPALS.breakGlass).allowed, `${action} break-glass`).toBe(true);
  });

  it('lets the security account deploy role maintain org GuardDuty while a Developer cannot', () => {
    const action = 'guardduty:UpdateOrganizationConfiguration';
    expect(as(action, PRINCIPALS.securityExecRole).allowed).toBe(true);
    expect(as(action, PRINCIPALS.developer).allowed).toBe(false);
  });

  const ROLE_ACTIONS = [
    'iam:CreateRole',
    'iam:DeleteRole',
    'iam:UpdateAssumeRolePolicy',
    'iam:PutRolePolicy',
    'iam:DeleteRolePolicy',
    'iam:AttachRolePolicy',
    'iam:DetachRolePolicy',
    'iam:PutRolePermissionsBoundary',
    'iam:DeleteRolePermissionsBoundary',
  ];
  const ROLE_ARNS = [
    `arn:aws:iam::${ACCOUNT}:role/cdk-hnb659fds-cfn-exec-role-x`,
    `arn:aws:iam::${ACCOUNT}:role/BreakGlassAdmin`,
    `arn:aws:iam::${ACCOUNT}:role/some/path/cdk-hnb659fds-cfn-exec-role-x`,
    `arn:aws:iam::${ACCOUNT}:role/path/BreakGlassAdmin`,
  ];
  const asOn = (action: string, principal: string, resource: string) =>
    evaluateDenyPolicies(baseline, { action, resource, context: { 'aws:PrincipalArn': principal } });

  it('stops ordinary principals recreating or editing the exempt roles, including with an IAM path', () => {
    for (const action of ROLE_ACTIONS) {
      for (const resource of ROLE_ARNS) {
        for (const principal of [PRINCIPALS.admin, PRINCIPALS.developer]) {
          const verdict = asOn(action, principal, resource);
          expect(verdict.allowed, `${action} ${principal} ${resource}`).toBe(false);
          expect(verdict.deniedBy).toEqual(['baseline/DenyTamperingWithExemptRolesExceptDeployAndBreakGlass']);
        }
      }
    }
  });

  it('lets the CDK exec role and BreakGlassAdmin manage those roles, and leaves other roles alone', () => {
    for (const action of ROLE_ACTIONS) {
      for (const resource of ROLE_ARNS) {
        expect(asOn(action, PRINCIPALS.execRole, resource).allowed, `${action} exec`).toBe(true);
        expect(asOn(action, PRINCIPALS.breakGlass, resource).allowed, `${action} break-glass`).toBe(true);
      }
      expect(asOn(action, PRINCIPALS.developer, `arn:aws:iam::${ACCOUNT}:role/qmath-dev-profile-fn`).allowed, action).toBe(true);
    }
  });

  it('limits the only exemption to the CDK exec role and BreakGlassAdmin on the two conditioned statements', () => {
    const statements = load('qmath-scp-protect-security-baseline').Statement;
    const conditioned = statements.filter((s) => s.Condition !== undefined);
    expect(conditioned.map((s) => s.Sid)).toEqual([
      'DenyWeakeningSecurityBaselineExceptDeployAndBreakGlass',
      'DenyTamperingWithExemptRolesExceptDeployAndBreakGlass',
    ]);
    for (const statement of conditioned) {
      expect(statement.Condition).toEqual({
        ArnNotLike: {
          'aws:PrincipalArn': [
            'arn:aws:iam::*:role/cdk-hnb659fds-cfn-exec-role-*',
            'arn:aws:iam::*:role/BreakGlassAdmin',
          ],
        },
      });
    }
    for (const statement of statements.filter((s) => s.Condition === undefined)) {
      const actions = [statement.Action ?? []].flat();
      expect(actions.every((a) => /:(Stop|Delete|Disassociate|Disable)/.test(a))).toBe(true);
    }
  });

  it('leaves read-only and unrelated actions alone', () => {
    for (const action of ['cloudtrail:LookupEvents', 'guardduty:ListFindings', 's3:GetObject']) {
      expect(evaluateDenyPolicies(baseline, { action, context: { 'aws:PrincipalArn': `arn:aws:iam::${ACCOUNT}:role/Admin` } }).allowed, action).toBe(true);
    }
  });

  it('suspended accounts are denied everything', () => {
    expect(evaluateDenyPolicies({ s: load('qmath-scp-deny-all-suspended') }, { action: 's3:GetObject', resource: 'arn:aws:s3:::b/k' }).allowed).toBe(false);
  });
});

describe('rcp-data-perimeter', () => {
  const org: RequestContext = { 'aws:PrincipalOrgID': ORGANIZATION_ID, 'aws:PrincipalIsAWSService': 'false', 'aws:SecureTransport': 'true' };
  const services = ['s3:GetObject', 'kms:Decrypt', 'sqs:SendMessage', 'secretsmanager:GetSecretValue', 'sts:AssumeRole'];

  it('allows org principals over TLS on every perimeter service', () => {
    for (const action of services) expect(evaluateDenyPolicies(perimeter, { action, context: org }).allowed, action).toBe(true);
  });

  it('denies principals from another organization', () => {
    for (const action of services) {
      const verdict = evaluateDenyPolicies(perimeter, { action, context: { ...org, 'aws:PrincipalOrgID': OTHER_ORG } });
      expect(verdict.allowed, action).toBe(false);
    }
  });

  it('denies anonymous access and principals outside any organization', () => {
    for (const action of services) {
      expect(evaluateDenyPolicies(perimeter, { action, context: { 'aws:SecureTransport': 'true' } }).allowed, action).toBe(false);
    }
  });

  it('allows AWS service principals (CloudFront OAC, CloudTrail, Firehose)', () => {
    const service = { 'aws:PrincipalIsAWSService': 'true', 'aws:SecureTransport': 'true' };
    for (const action of ['s3:GetObject', 's3:PutObject', 'kms:GenerateDataKey']) {
      expect(evaluateDenyPolicies(perimeter, { action, context: service }).allowed, action).toBe(true);
    }
  });

  it('denies plain-HTTP access even for org principals', () => {
    for (const action of services) {
      expect(evaluateDenyPolicies(perimeter, { action, context: { ...org, 'aws:SecureTransport': 'false' } }).allowed, action).toBe(false);
    }
  });

  describe('federation (ADR-0038)', () => {
    const federated = (provider: string, resourceOrg = ORGANIZATION_ID): RequestContext => ({
      'aws:SecureTransport': 'true',
      'aws:FederatedProvider': provider,
      'aws:ResourceOrgID': resourceOrg,
    });
    const github = `arn:aws:iam::${ACCOUNT}:oidc-provider/token.actions.githubusercontent.com`;
    const sso = `arn:aws:iam::${ACCOUNT}:saml-provider/AWSSSO_0123456789abcdef_DO_NOT_DELETE`;

    it('allows GitHub OIDC and Identity Center SAML into org roles', () => {
      expect(evaluateDenyPolicies(perimeter, { action: 'sts:AssumeRoleWithWebIdentity', context: federated(github) }).allowed).toBe(true);
      expect(evaluateDenyPolicies(perimeter, { action: 'sts:AssumeRoleWithSAML', context: federated(sso) }).allowed).toBe(true);
    });

    it('lets federated sessions tag and set source identity, but not non-org plain callers', () => {
      for (const action of ['sts:TagSession', 'sts:SetSourceIdentity']) {
        expect(evaluateDenyPolicies(perimeter, { action, context: federated(github) }).allowed, action).toBe(true);
        expect(evaluateDenyPolicies(perimeter, { action, context: { 'aws:SecureTransport': 'true' } }).allowed, action).toBe(false);
      }
    });

    it('denies other identity providers and roles outside the org', () => {
      const other = `arn:aws:iam::${ACCOUNT}:oidc-provider/accounts.example.com`;
      expect(evaluateDenyPolicies(perimeter, { action: 'sts:AssumeRoleWithWebIdentity', context: federated(other) }).allowed).toBe(false);
      expect(evaluateDenyPolicies(perimeter, { action: 'sts:AssumeRoleWithSAML', context: federated(sso, OTHER_ORG) }).allowed).toBe(false);
      expect(evaluateDenyPolicies(perimeter, { action: 'sts:AssumeRoleWithWebIdentity', context: { 'aws:SecureTransport': 'true' } }).allowed).toBe(false);
    });
  });
});

describe('tag policy', () => {
  const tags = (JSON.parse(readFileSync(new URL('tag-policy-qmath.json', import.meta.url), 'utf8')) as {
    tags: Record<string, { tag_key: { '@@assign': string }; tag_value?: { '@@assign': string[] }; enforced_for?: { '@@assign': string[] } }>;
  }).tags;

  it('defines exactly the four cost-allocation tags', () => {
    expect(Object.keys(tags).sort()).toEqual(['qmath:data-class', 'qmath:env', 'qmath:module', 'qmath:owner']);
    for (const [key, rule] of Object.entries(tags)) expect(rule.tag_key['@@assign']).toBe(key);
  });

  it('restricts env values to the platform environments', () => {
    expect(tags['qmath:env']?.tag_value?.['@@assign']).toEqual(expect.arrayContaining(['dev', 'prod']));
    expect(tags['qmath:env']?.tag_value?.['@@assign']).not.toContain('staging');
  });

  it('allows every backlog module as a qmath:module value', () => {
    const modulesYaml = readFileSync(new URL('../../../../backlog/modules.yaml', import.meta.url), 'utf8');
    const keys = [...modulesYaml.matchAll(/^ {2}- key: (\w+)$/gm)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(5);
    expect(tags['qmath:module']?.tag_value?.['@@assign']).toEqual(expect.arrayContaining(keys as string[]));
  });

  it('allows the non-backlog owners named in the security doc as qmath:module values', () => {
    expect(tags['qmath:module']?.tag_value?.['@@assign']).toEqual(
      expect.arrayContaining(['privacy', 'identity', 'networking', 'frontend']),
    );
  });

  it('enforces values on data stores for env, module and data-class', () => {
    for (const key of ['qmath:env', 'qmath:module', 'qmath:data-class']) {
      expect(tags[key]?.enforced_for?.['@@assign']).toEqual(expect.arrayContaining(['dynamodb:table', 's3:bucket']));
    }
  });
});
