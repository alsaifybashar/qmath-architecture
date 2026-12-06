# ADR-0042: Real organization baseline: leave the managed "AWS Settings" setup, Identity Center in eu-north-1, account mapping, break-glass and bootstrap conventions

- **Status:** Proposed (2026-12-06). PO decisions taken on 2026-12-06 are marked *(PO)*. Amends ADR-0001 and ADR-0039 (account mapping, break-glass), ADR-0002 (us-east-1 SCP scope, `crossRegionReferences`) and ADR-0041 (Bedrock quota assumption).
- **Sources:** read-only inventory of organization `o-cvgi7a46ul` on 2026-12-06 (Organizations, IAM, Identity Center, Budgets, CloudTrail event history, Bedrock, Service Quotas); `infra/config/accounts.ts`; `backlog/epics/ORG.yaml`.

## Context
The account IDs, organization ID and Identity Center IDs in the repo did not match AWS. The real organization on 2026-12-06:
- **Organization and accounts.** Organization `o-cvgi7a46ul` with management account 863251547407. Two members:
  - 379161608901 "Minimum Delightful Product", empty.
  - 537388953449 "Identity Delegated Admin".
  There are no OUs. `qmath-security`, `qmath-prod` and `qmath-recovery` do not exist. The account quota is 10.
- **Managed setup.** The organization was created through AWS's managed "AWS Settings" / Builder ID onboarding. `AWSManagedSettingsAdminRole` attached `ManagedAccountSecurityControlPolicy`, `AdvancedModeRegionRestrictionSecurityControlPolicy` and `ManagedAccountResourceControlPolicy` to the root, and replaced the root SCPs once on 2026-12-06.
- **The managed region SCP blocks CDK in us-east-1.** It allows only global services there, not CloudFormation, SSM, Lambda or ECR.
- **Identity Center** is an organization instance with **home region us-east-1**. Permission sets are not enabled and it has one user. Access goes through `/managed/AccountFullAccessRole`. A home region cannot be changed; the only way to move it is to delete the instance and recreate it.
- **No baseline security.** There is no CloudTrail trail, GuardDuty, Config, Security Hub, budget, break-glass user or alternate contact. Centralized root access is enabled.
- **Bedrock.** The `eu.anthropic.*` inference profiles are active in eu-north-1 with non-zero cross-Region tokens-per-minute quotas, for example Sonnet 5.5 at 6M. ADR-0041 assumed 0. The Anthropic use-case form has not been submitted.
- **ORG-01 policy text** blocks `lambda:*`, `logs:*` and `kms:*` in us-east-1. This breaks `crossRegionReferences`, which CLAUDE.md §2.3 allows, and the us-east-1 WAF and CloudFront log delivery (README §11.1).

## Decision
- **Leave the managed setup** *(PO)*. The organization becomes a standard self-managed organization. The managed root SCPs and RCP are replaced by the QmathOrg-Guardrails policies (ORG-01, ORG-06). The `/managed/` roles are kept or removed according to the AWS Support answer. This happens only after break-glass access is tested.
- **Identity Center in eu-north-1** *(PO)*:
  - Delete the us-east-1 instance and recreate the organization instance with home region **eu-north-1**.
  - Use the AWS-owned key.
  - Require MFA at every sign-in, with FIDO2 or an authenticator app only, and an 8 h portal session.
  - Permission sets are created by ORG-02 in its own eu-north-1 stack (`QmathOrg-Identity`). `AWS::SSO` resources must live in the home region.
- **Account mapping** *(PO)*:
  - 379161608901 is renamed and used as `qmath-dev`.
  - `qmath-security`, `qmath-prod` and `qmath-recovery` are created with `organizations create-account`, using emails of the form `aws+qmath-<name>@<base>`.
  - 537388953449 is closed once Identity Center no longer depends on it.
  - `qmath-factory` is not created yet; ADR-0041 stays Proposed.
- **Permission set names** follow README §10:
  - `QmathAdministrator`, `QmathDeveloper`, `QmathProdReadOnly`, `QmathProdOperator`, `QmathOpsApprover`, `QmathSecurityAudit`, `QmathAnalyst`, `QmathBilling`.
  - Owners also hold `QmathAdministrator` on the management account (1 h), so routine QmathOrg deploys do not need break-glass.
  - A temporary `BootstrapAdmin` permission set exists only until ORG-02 is verified.
- **Break-glass:**
  - Two IAM users, `breakglass-1` and `breakglass-2`, in the management account. Console only, no access keys, two FIDO2 keys each.
  - In member accounts, they assume a `BreakGlassAdmin` role (MFA required, 1 h sessions).
  - `OrganizationAccountAccessRole` is removed from member accounts once `BreakGlassAdmin` is tested.
  - The management root user keeps a password and two hardware keys, sealed.
  - `qmath-recovery` keeps its own root user, sealed with a password and hardware MFA (ADR-0039).
  - All other member accounts have no root credentials (centralized root access).
- **Per-account baseline** (new backlog task ORG-05):
  - A service-managed CloudFormation StackSet from the QmathOrg app, auto-deployed to every account in eu-north-1.
  - It creates `qmath-cfn-exec`, `qmath-boundary-<module>` plus `qmath-boundary-platform`, and `BreakGlassAdmin`.
  - The template is synthesized by CDK, not hand-written.
  - The StackSet deploys through a service-linked role, so it works under `scp-protect-security-baseline`.
- **CDK bootstrap:**
  - Qualifier `qmath` (README §10: `cdk-qmath-*`).
  - `--cloudformation-execution-policies arn:aws:iam::<id>:policy/qmath-cfn-exec` and termination protection.
  - dev, prod and security are bootstrapped in eu-north-1 and us-east-1. Recovery is bootstrapped only by RB-15.
  - Bootstrap runs before an account is moved into a governed OU.
- **Edge values across Regions:**
  - Edge stacks write certificate and WAF ARNs to SSM parameters `/qmath/{env}/edge/*` in us-east-1.
  - eu-north-1 stacks read them with a custom resource.
  - This replaces the `crossRegionReferences` exception in CLAUDE.md §2.3. ORG-06 widens `scp-region-lock` in us-east-1 for those SSM parameters, for `logs` (WAF and CloudFront log delivery) and for the `alarms-critical-use1` topic.
- **Org security services:**
  - Trusted access and delegated admin to `qmath-security` for CloudTrail, GuardDuty, Security Hub, Config and Access Analyzer.
  - RAM sharing with the organization, and AWS Backup cross-account backup.
  - These are one-off CLI calls from the management account, recorded in the RB-15 rebuild procedure.
  - The organization trail (ORG-03) is a prerequisite for ORG-02's break-glass alarms.
- **Bedrock quotas:** ADR-0041's "new accounts start at 0" no longer applies to the management account. Each account's quota is checked in Service Quotas when the account is created.

## Alternatives considered
- **Keep Identity Center in us-east-1 and add eu-north-1 as a replica Region.** Rejected: the authoritative workforce identity data would stay in the USA, and the managed setup could keep rewriting the SCPs.
- **Create all-new accounts and close 379161608901.** Rejected: the account is empty and closing it would use quota for 90 days.
- **Keep `OrganizationAccountAccessRole` as break-glass.** Rejected: the SCPs exempt only `BreakGlassAdmin` and the CDK execution role.

## Consequences
- **Irreversible steps.** Deleting and recreating Identity Center, and closing an account, cannot be undone. Both are gated on tested break-glass access and an AWS Support answer about leaving the managed setup.
- **Residency notes for the DPIA:**
  - Multi-party approval teams can only be created in us-east-1, so approver identities live there.
  - AWS recommends a separate recovery organization. We keep `qmath-recovery` in the same organization (ADR-0039).
  - GuardDuty cannot run in the EU Regions that the SCPs open only for Bedrock inference.
- **Documents to update:**
  - Account IDs in `infra/config/accounts.ts`.
  - The ORG-02 description.
  - README §3.2, which gains the Tooling and Recovery OUs.
  - CLAUDE.md §2.3, the `crossRegionReferences` exception.
