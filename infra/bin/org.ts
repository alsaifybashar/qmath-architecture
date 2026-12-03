import * as cdk from 'aws-cdk-lib';
import { OrgGuardrailsStack } from '../lib/org/policies/org-guardrails-stack.js';
import { parseRolloutStage } from '../lib/org/policies/index.js';

const app = new cdk.App();

// AWS Organizations is a global service whose control plane (and CloudFormation
// resource types) live in us-east-1. The management account is outside the SCP/RCP effect.
// Deploy notes for the human:
//  - Before `-c orgPolicyStage=all`, detach the hand-made region SCP (it still allows us-east-1 and
//    us-west-2) from every OU that receives the qmath SCPs: FullAWSAccess + 4 qmath SCPs + the old
//    one exceeds the 5-per-target quota and the attachment fails. Delete it after Dev is verified.
//  - Remove the unused QmathAdminRole roles by hand in the four qmath accounts after deploying.
//  - The security baseline SCP lets only the CDK cfn-exec role and BreakGlassAdmin change GuardDuty
//    (including UpdateOrganizationConfiguration in qmath-security, the delegated admin) and CloudTrail
//    settings. Stop/delete/disassociate actions are denied to everyone; change those from nowhere
//    except by editing the SCP.
//  - The baseline SCP also denies iam:CreateRole/DeleteRole/UpdateAssumeRolePolicy/Put|Delete|Attach|Detach
//    RolePolicy/Put|DeleteRolePermissionsBoundary on the CDK cfn-exec role and BreakGlassAdmin (with or
//    without an IAM path) to everyone except those same two roles, so nobody can forge an exempt role
//    name. Chosen exemption: the cfn-exec role (as for the GuardDuty/CloudTrail update statement) plus
//    BreakGlassAdmin. `cdk bootstrap` and bootstrap-template upgrades run with the caller's own
//    credentials, so run them as BreakGlassAdmin (or before the account is moved into a governed OU).
//  - The region-lock statement denying us-east-1 S3 writes to foreign accounts only applies when the
//    request carries aws:ResourceAccount (Null=false), so CDK bootstrap's s3:CreateBucket is not blocked
//    if that key is absent; a cross-account write always carries it.
//  - Edge (us-east-1) stacks must not use CDK `crossRegionReferences`: its custom-resource Lambdas
//    are denied there. Pass values through SSM parameters or context instead.
//  - Before the first deploy, enable the policy types on the root (once, from the management account):
//      aws organizations enable-policy-type --root-id r-xxxx --policy-type RESOURCE_CONTROL_POLICY
//      aws organizations enable-policy-type --root-id r-xxxx --policy-type TAG_POLICY
//    Without them AWS::Organizations::Policy creation fails for the RCP and the tag policy.
//  - After the stack creates the OUs, move the accounts by hand (aws organizations move-account):
//    qmath-dev -> Workloads/Dev, qmath-prod -> Workloads/Prod, qmath-security -> Security,
//    qmath-recovery -> Recovery. Until then nothing is governed and the Dev-first rollout tests nothing.
// Policies attach to the Dev OU only until `-c orgPolicyStage=all` (ADR-0002: test in Dev first).
new OrgGuardrailsStack(app, 'QmathOrg-Guardrails', {
  rolloutStage: parseRolloutStage(app.node.tryGetContext('orgPolicyStage')),
  env: { region: 'us-east-1' },
  description: 'Qmath organization OUs, region-lock and Bedrock SCPs, data-perimeter RCP, tag policy',
});
