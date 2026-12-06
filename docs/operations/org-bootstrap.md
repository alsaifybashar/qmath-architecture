# Organization bootstrap (ADR-0042)

This one-time procedure turns the managed "AWS Settings" organization `o-cvgi7a46ul` into the organization of ADR-0001, ADR-0039 and ADR-0042. It is also the organization part of the RB-15 rebuild.

A human with management-account credentials runs every step. Agents never get organization credentials (ORG epic).

- Steps marked **⚠** cannot be undone. Do not start one until the gate before it has passed.
- Each step ends with a **Check**. Do not go on until it passes.
- Write each new ID into the record at the end of this file, and into `infra/config/accounts.ts` through a PR where the step says so.

## 0. Prerequisites

- AWS CLI v2 and Node from `.nvmrc`. Run `pnpm install` at the repo root.
- A CLI profile for the management account 863251547407 with administrator rights. Today that is the root user or `/managed/AccountFullAccessRole`; after step 1 it is a break-glass user.

  ```sh
  export AWS_PROFILE=qmath-mgmt
  aws sts get-caller-identity --query Account --output text   # 863251547407
  export ROOT_ID=$(aws organizations list-roots --query 'Roots[0].Id' --output text)
  ```
- Four hardware FIDO2 keys: two for each break-glass user.
- A mailbox base for new accounts: `aws+qmath-<name>@<base>` (ADR-0042).

## 1. Break-glass users and contacts

Do this first. Every later gate depends on it.

1. In the management account, create IAM users `breakglass-1` and `breakglass-2`. Give them console access only: no access keys and `AdministratorAccess`.
   ```sh
   for u in breakglass-1 breakglass-2; do
     aws iam create-user --user-name $u
     aws iam attach-user-policy --user-name $u --policy-arn arn:aws:iam::aws:policy/AdministratorAccess
     aws iam create-login-profile --user-name $u --password "$(openssl rand -base64 30)" --password-reset-required
   done
   ```
   Sign in as each user, set a new password and register **two** FIDO2 keys per user in the console. Seal the passwords (owner-held password manager plus a printed copy).
2. Seal the management root user with its password and two hardware keys.
3. Set the alternate contacts (billing, operations, security) on the management account:
   ```sh
   aws account put-alternate-contact --alternate-contact-type SECURITY \
     --name "Qmath security" --email-address "<security mailbox>" --phone-number "<phone>" --title "Owner"
   ```
   Repeat with `OPERATIONS` and `BILLING`.

**Check:** sign in as `breakglass-1` and `breakglass-2`, in a private window each, with a FIDO2 key. Run `aws iam list-mfa-devices --user-name breakglass-1`; it shows 2 devices.

## 2. Ask AWS Support about leaving the managed setup

Open a Support case from the management account. Category: Account and billing, Organizations. Ask:

> The organization was created through the managed "AWS Settings" onboarding. `AWSManagedSettingsAdminRole` attached `ManagedAccountSecurityControlPolicy`, `AdvancedModeRegionRestrictionSecurityControlPolicy` and `ManagedAccountResourceControlPolicy` to the root. We want to run a standard self-managed organization with our own SCPs and RCPs. How do we leave the managed setup so it no longer rewrites root policies? Can we delete the `/managed/` roles afterwards? Does anything break if we detach the managed policies?

Record the case ID. Steps 3 and 5 can go ahead while you wait. Steps 4, 6.3 and 8 cannot.

**Gate A:** the Support answer is recorded below.

## 3. Accounts

1. Enable trusted access for account management and StackSets:
   ```sh
   aws organizations enable-aws-service-access --service-principal account.amazonaws.com
   aws cloudformation activate-organizations-access --region eu-north-1
   ```
2. Rename the dev account:
   ```sh
   aws account put-account-name --account-id 379161608901 --account-name qmath-dev
   ```
3. Create the three missing accounts. Each takes a few minutes.
   ```sh
   for n in security prod recovery; do
     aws organizations create-account --account-name qmath-$n --email "aws+qmath-$n@<base>" \
       --iam-user-access-to-billing DENY --query 'CreateAccountStatus.Id' --output text
   done
   aws organizations list-create-account-status --states SUCCEEDED FAILED \
     --query 'CreateAccountStatuses[].[AccountName,State,AccountId,FailureReason]' --output table
   ```
4. Put the three IDs in `infra/config/accounts.ts`, replacing the `NOT-CREATED-` markers, through a PR. CI checks that every environment synthesizes into its own account.
5. `qmath-recovery` keeps its own root user (ADR-0039). Run the password-recovery flow for its email once, set a password and a hardware MFA key, then seal both. The other new accounts get no root credentials (centralized root access).

**Check:** `aws organizations list-accounts --query 'Accounts[].[Name,Id,Status]' --output table` shows the management account, qmath-dev, qmath-security, qmath-prod, qmath-recovery and 537388953449, all ACTIVE.

## 4. ⚠ Identity Center in eu-north-1

**Gates:** step 1 check passed (break-glass works) and Gate A (Support answer).

Deleting the instance ends every Identity Center session, including the `/managed/AccountFullAccessRole` access. From now on, use break-glass.

1. Sign in as `breakglass-1`. Record the existing assignments so you can recreate who has access:
   ```sh
   aws sso-admin list-instances --region us-east-1
   ```
2. Remove the delegated admin:
   ```sh
   aws organizations deregister-delegated-administrator --account-id 537388953449 --service-principal sso.amazonaws.com
   ```
3. **⚠** In the console (IAM Identity Center, region us-east-1), open Settings, then Delete IAM Identity Center configuration.
4. Switch the console to **eu-north-1** and choose Enable, then "Enable with AWS Organizations". Use the AWS-owned key and the Identity Center directory.
5. Settings:
   - Authentication: MFA every sign-in, with security keys and authenticator apps only. Without a registered device, require one at sign-in.
   - Session duration: 8 h.
6. Create the group `qmath-admins`. Create one user per owner and add them to the group.
7. Create a temporary permission set `BootstrapAdmin` (`AdministratorAccess`, 1 h) and assign it to `qmath-admins` on the management account and qmath-dev. ORG-02 replaces it, and a human deletes it once ORG-02 is verified.
8. Record the IDs:
   ```sh
   aws sso-admin list-instances --region eu-north-1
   aws identitystore list-groups --identity-store-id <d-...> --region eu-north-1 \
     --filters AttributePath=DisplayName,AttributeValue=qmath-admins
   ```
   Put them in `IDENTITY_CENTER` in `infra/config/accounts.ts`: `instanceArn`, `identityStoreId`, `homeRegion: 'eu-north-1'`, and a new `adminsGroupId`. Do this through a PR.

**Check:** sign in at the new access portal with MFA and open the qmath-dev account as `BootstrapAdmin`. Then run `aws sso-admin list-instances --region us-east-1`; it returns nothing.

## 5. Organization services (management account)

```sh
aws organizations enable-policy-type --root-id $ROOT_ID --policy-type SERVICE_CONTROL_POLICY || true
aws organizations enable-policy-type --root-id $ROOT_ID --policy-type RESOURCE_CONTROL_POLICY || true
aws organizations enable-policy-type --root-id $ROOT_ID --policy-type TAG_POLICY
SEC=<qmath-security id>
for p in cloudtrail.amazonaws.com guardduty.amazonaws.com securityhub.amazonaws.com config.amazonaws.com \
         config-multiaccountsetup.amazonaws.com access-analyzer.amazonaws.com ram.amazonaws.com backup.amazonaws.com; do
  aws organizations enable-aws-service-access --service-principal $p
done
aws cloudtrail register-organization-delegated-admin --member-account-id $SEC --region eu-north-1
aws guardduty enable-organization-admin-account --admin-account-id $SEC --region eu-north-1
aws securityhub enable-organization-admin-account --admin-account-id $SEC --region eu-north-1
aws organizations register-delegated-administrator --account-id $SEC --service-principal config.amazonaws.com
aws organizations register-delegated-administrator --account-id $SEC --service-principal access-analyzer.amazonaws.com
aws ram enable-sharing-with-aws-organization
aws backup update-global-settings --global-settings isCrossAccountBackupEnabled=true --region eu-north-1
```

**Check:** `aws organizations list-delegated-administrators --query 'DelegatedAdministrators[].[Name,Id]'` lists qmath-security, and `aws organizations describe-organization` shows the policy types ENABLED.

## 6. Guardrails, baseline and CDK bootstrap

**Needs:** ORG-01, ORG-05 and ORG-06 merged on `main`.

1. Bootstrap the management account. It is outside the StackSet's reach and the SCPs, so it uses `AdministratorAccess`:
   ```sh
   cd infra
   npx cdk bootstrap aws://863251547407/us-east-1 aws://863251547407/eu-north-1 \
     --qualifier qmath --termination-protection \
     --cloudformation-execution-policies arn:aws:iam::aws:policy/AdministratorAccess
   ```
2. Deploy the guardrails with Dev-first rollout. This creates the OUs and attaches the policies to the Dev OU only.
   ```sh
   npx cdk deploy -a "npx tsx bin/org.ts" QmathOrg-Guardrails -c orgPolicyStage=dev \
     --parameters OrganizationRootId=$ROOT_ID
   ```
3. **Gate A applies.** Detach the managed root policies as Support advised, and make sure `FullAWSAccess` stays on the root:
   ```sh
   aws organizations list-policies-for-target --target-id $ROOT_ID --filter SERVICE_CONTROL_POLICY
   aws organizations detach-policy --target-id $ROOT_ID --policy-id <managed policy id>
   ```
   Repeat for `RESOURCE_CONTROL_POLICY`.
4. Deploy the baseline StackSet (ORG-05). Target the root so every member account gets `qmath-cfn-exec`, the boundaries and `BreakGlassAdmin`:
   ```sh
   npx cdk deploy -a "npx tsx bin/org.ts" QmathOrg-Baseline --parameters TargetOuIds=$ROOT_ID
   ```
   **Check:** in qmath-dev, `aws iam get-policy --policy-arn arn:aws:iam::379161608901:policy/qmath-cfn-exec` succeeds.
5. Bootstrap the workload accounts while they are still outside the governed OUs. Use `BootstrapAdmin` in each account, or `OrganizationAccountAccessRole` from the management account:
   ```sh
   for acct in 379161608901 <prod> <security>; do
     AWS_PROFILE=<profile for $acct> npx cdk bootstrap aws://$acct/eu-north-1 aws://$acct/us-east-1 \
       --qualifier qmath --termination-protection \
       --cloudformation-execution-policies arn:aws:iam::$acct:policy/qmath-cfn-exec
   done
   ```
   Do not bootstrap qmath-recovery here; only RB-15 bootstraps it.
6. Move the accounts:
   ```sh
   ou() { aws organizations list-organizational-units-for-parent --parent-id $1 \
          --query "OrganizationalUnits[?Name=='$2'].Id" --output text; }
   WL=$(ou $ROOT_ID Workloads)
   aws organizations move-account --account-id 379161608901 --source-parent-id $ROOT_ID --destination-parent-id $(ou $WL Dev)
   ```
   Do the same for prod into `Workloads/Prod`, security into `Security` and recovery into `Recovery`.
7. Test in Dev. Sign in to qmath-dev as `BootstrapAdmin`:
   - `aws ec2 describe-instances --region eu-west-1` must be denied.
   - A Bedrock `InvokeModel` on a `us.` profile must be denied.
   - `aws s3 ls` in eu-north-1 must work.
8. Roll out to every OU: `npx cdk deploy ... -c orgPolicyStage=all`.

**Check:** `aws organizations list-policies-for-target --target-id <Prod OU>` lists the qmath SCPs. In qmath-prod, a policy-simulator call for `ec2:RunInstances` in eu-west-1 returns `explicitDeny`.

## 7. Break-glass into member accounts

1. From `breakglass-1`, switch role into `BreakGlassAdmin` in qmath-dev. **Check:** it works with MFA, and the session lasts at most 1 h.
2. Once that works in every account, delete `OrganizationAccountAccessRole` in each member account (ADR-0042). Use `BreakGlassAdmin`, because the baseline SCP lets only that role and cfn-exec change roles.
3. After ORG-02 and ORG-03 are deployed: a break-glass console login must page `alarms-critical`.

## 8. ⚠ Close 537388953449

**Gates:** step 4 is done and nothing references the account (`aws organizations list-delegated-administrators`).

```sh
aws organizations close-account --account-id 537388953449
```

The account stays SUSPENDED for 90 days and counts against the account quota during that time.

## 9. GitHub (needed for FND-11)

```sh
gh api -X PUT repos/<owner>/qmath-architecture/environments/dev
gh api -X PUT repos/<owner>/qmath-architecture/environments/prod \
  --input - <<<'{"reviewers":[{"type":"User","id":<owner user id>}],"prevent_self_review":true,"deployment_branch_policy":{"protected_branches":true,"custom_branch_policies":false}}'
```

After FND-11's CI/CD stack is deployed, set the repo variables `AWS_PLAN_ROLE_ARN_DEV`, `AWS_PLAN_ROLE_ARN_PROD` and `AWS_DEPLOY_ROLE_ARN_DEV`. FND-11 names the exact variables.

## Record

| Item | Value | Date | By |
|---|---|---|---|
| Support case (step 2) | | | |
| Support answer summary | | | |
| qmath-security ID | | | |
| qmath-prod ID | | | |
| qmath-recovery ID | | | |
| Identity Center instance ARN (eu-north-1) | | | |
| Identity store ID | | | |
| qmath-admins group ID | | | |
| Root ID | | | |
| Managed policies detached (IDs) | | | |
| 537388953449 closed | | | |
