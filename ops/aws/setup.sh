#!/usr/bin/env bash
# Idempotent setup of the Bedrock-only AWS account (docs/operations/bedrock-account-setup.md).
# Usage: BEDROCK_ACCOUNT_ID=... VERCEL_TEAM_SLUG=... ALERT_EMAIL=... ops/aws/setup.sh
# Optional: QMATH_SCP_TARGET_ID (must be BEDROCK_ACCOUNT_ID: the SCPs lock a whole account to eu-north-1), QMATH_CONFIRM_OBJECT_LOCK=yes (COMPLIANCE lock is irreversible),
# DRY_RUN=1 (print mutating commands only).
# SCPs: the caller must be a delegated Organizations policy administrator for the Bedrock account (or run this step
# separately from the management account). SCPs never apply to the management account itself; if the Bedrock account
# is the management account, the Deny statements in the role policies are the only EU guard (record this in the DPIA).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REGION="eu-north-1"
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"
export AWS_PAGER=""

: "${BEDROCK_ACCOUNT_ID:?set BEDROCK_ACCOUNT_ID (12 digits)}"
: "${VERCEL_TEAM_SLUG:?set VERCEL_TEAM_SLUG}"
: "${ALERT_EMAIL:?set ALERT_EMAIL}"
DRY_RUN="${DRY_RUN:-0}"

[[ "$BEDROCK_ACCOUNT_ID" =~ ^[0-9]{12}$ ]] || { echo "BEDROCK_ACCOUNT_ID must be 12 digits" >&2; exit 2; }
[[ "$VERCEL_TEAM_SLUG" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "VERCEL_TEAM_SLUG must be lowercase letters, digits, dashes" >&2; exit 2; }
[[ "$ALERT_EMAIL" =~ ^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]+$ ]] || { echo "ALERT_EMAIL is not a valid address" >&2; exit 2; }

if [[ "${AWS_ACCESS_KEY_ID:-}" == AKIA* ]]; then
  echo "Refusing to run with a long-lived access key (AKIA...). Use SSO or an assumed role." >&2
  exit 2
fi

if [[ -n "${QMATH_SCP_TARGET_ID:-}" && "$QMATH_SCP_TARGET_ID" != "$BEDROCK_ACCOUNT_ID" ]]; then
  echo "QMATH_SCP_TARGET_ID must be the Bedrock account id: attaching these SCPs to an org root or OU would lock every account in it" >&2
  exit 2
fi

caller_account="$(aws sts get-caller-identity --query Account --output text)"
if [[ "$caller_account" != "$BEDROCK_ACCOUNT_ID" ]]; then
  echo "Credentials belong to a different account than BEDROCK_ACCOUNT_ID" >&2
  exit 2
fi
caller_arn="$(aws sts get-caller-identity --query Arn --output text)"
if [[ "$caller_arn" != *":assumed-role/"* ]]; then
  echo "Refusing to run as $caller_arn: use SSO or an assumed role, not IAM user keys" >&2
  exit 2
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

render() {
  local src="$HERE/$1" dst="$WORK/$1"
  sed -e "s|<BEDROCK_ACCOUNT_ID>|$BEDROCK_ACCOUNT_ID|g" \
      -e "s|<VERCEL_TEAM_SLUG>|$VERCEL_TEAM_SLUG|g" \
      -e "s|<ALERT_EMAIL>|$ALERT_EMAIL|g" \
      -e "s|<BUCKET_NAME>|${2:-}|g" "$src" > "$dst"
  if grep -Eq '<[A-Z_]+>' "$dst"; then
    echo "Unreplaced placeholder in $1" >&2
    exit 2
  fi
  printf '%s' "$dst"
}

run() {
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "DRY_RUN: aws $*"
  else
    aws "$@"
  fi
}

exists() { aws "$@" >/dev/null 2>&1; }

tolerate() {
  local pattern="$1" out; shift
  if out="$("$@" 2>&1)"; then
    [[ -z "$out" ]] || printf '%s\n' "$out"
    return 0
  fi
  if grep -q "$pattern" <<<"$out"; then return 0; fi
  echo "$out" >&2
  return 1
}

ensure_oidc_provider() {
  local url="$1" audience="$2" host="${1#https://}"
  local arn="arn:aws:iam::${BEDROCK_ACCOUNT_ID}:oidc-provider/${host}"
  if exists iam get-open-id-connect-provider --open-id-connect-provider-arn "$arn"; then
    run iam add-client-id-to-open-id-connect-provider --open-id-connect-provider-arn "$arn" --client-id "$audience"
  else
    run iam create-open-id-connect-provider --url "$url" --client-id-list "$audience"
  fi
}

ensure_role() {
  local name="$1" trust="$2"; shift 2
  local trust_file; trust_file="$(render "$trust")"
  if exists iam get-role --role-name "$name"; then
    run iam update-assume-role-policy --role-name "$name" --policy-document "file://$trust_file"
    run iam update-role --role-name "$name" --max-session-duration 3600
  else
    run iam create-role --role-name "$name" --assume-role-policy-document "file://$trust_file" \
      --max-session-duration 3600 --description "Qmath Bedrock account role (ops/aws)"
  fi
  local policy policy_file
  for policy in "$@"; do
    policy_file="$(render "$policy")"
    run iam put-role-policy --role-name "$name" --policy-name "${policy%.json}" --policy-document "file://$policy_file"
  done
  local attached stale keep
  attached="$(aws iam list-role-policies --role-name "$name" --query 'PolicyNames[]' --output text 2>/dev/null || true)"
  for stale in $attached; do
    keep=0
    for policy in "$@"; do
      [[ "${policy%.json}" == "$stale" ]] && keep=1
    done
    [[ "$keep" == "1" ]] || run iam delete-role-policy --role-name "$name" --policy-name "$stale"
  done
}

ensure_bucket() {
  local bucket="$1" lock="${2:-}" policy="${3:-s3-deny-insecure-transport.json}" out
  # Bucket names are global: a 403 means someone else owns this name, and writing to it would leak backups.
  if out="$(aws s3api head-bucket --bucket "$bucket" --expected-bucket-owner "$BEDROCK_ACCOUNT_ID" 2>&1)"; then
    :
  elif grep -qE '\(404\)|Not Found|NoSuchBucket' <<<"$out"; then
    if [[ "$lock" == "lock" ]]; then
      run s3api create-bucket --bucket "$bucket" --region "$REGION" \
        --create-bucket-configuration "LocationConstraint=$REGION" --object-lock-enabled-for-bucket
    else
      run s3api create-bucket --bucket "$bucket" --region "$REGION" \
        --create-bucket-configuration "LocationConstraint=$REGION"
    fi
  else
    echo "Bucket $bucket is not owned by account $BEDROCK_ACCOUNT_ID (or is unreachable): $out" >&2
    exit 2
  fi
  run s3api put-public-access-block --bucket "$bucket" --public-access-block-configuration "file://$HERE/s3-public-access-block.json"
  run s3api put-bucket-versioning --bucket "$bucket" --versioning-configuration Status=Enabled
  run s3api put-bucket-encryption --bucket "$bucket" --server-side-encryption-configuration "file://$HERE/s3-default-encryption.json"
  local policy_file; policy_file="$(render "$policy" "$bucket")"
  run s3api put-bucket-policy --bucket "$bucket" --policy "file://$policy_file"
}

ensure_budget() {
  local budget_file="$1" name="$2"
  local file; file="$(render "$budget_file")"
  if exists budgets describe-budget --account-id "$BEDROCK_ACCOUNT_ID" --budget-name "$name"; then
    run budgets update-budget --account-id "$BEDROCK_ACCOUNT_ID" --new-budget "file://$file"
  else
    run budgets create-budget --account-id "$BEDROCK_ACCOUNT_ID" --budget "file://$file"
  fi
  local subscribers n
  subscribers="$(render budget-subscribers.json)"
  for n in "$HERE"/budget-notification-*.json; do
    tolerate DuplicateRecordException run budgets create-notification --account-id "$BEDROCK_ACCOUNT_ID" --budget-name "$name" \
      --notification "file://$n" --subscribers "file://$subscribers"
  done
}

ensure_scp() {
  local name="$1" file="$2" target="$3" id content
  content="$(render "$file")"
  id="$(aws organizations list-policies --region us-east-1 --filter SERVICE_CONTROL_POLICY \
    --query "Policies[?Name=='${name}'].Id | [0]" --output text)"
  if [[ -z "$id" || "$id" == "None" ]]; then
    if [[ "$DRY_RUN" == "1" ]]; then
      run organizations create-policy --region us-east-1 --type SERVICE_CONTROL_POLICY --name "$name" \
        --description "Qmath EU residency guard" --content "file://$content"
      id="<new-policy-id>"
    else
      id="$(run organizations create-policy --region us-east-1 --type SERVICE_CONTROL_POLICY --name "$name" \
        --description "Qmath EU residency guard" --content "file://$content" --query Policy.PolicySummary.Id --output text)"
    fi
  else
    run organizations update-policy --region us-east-1 --policy-id "$id" --content "file://$content"
  fi
  tolerate DuplicatePolicyAttachmentException run organizations attach-policy --region us-east-1 --policy-id "$id" --target-id "$target"
}

echo "== OIDC providers"
ensure_oidc_provider "https://oidc.vercel.com/${VERCEL_TEAM_SLUG}" "https://vercel.com/${VERCEL_TEAM_SLUG}"
ensure_oidc_provider "https://token.actions.githubusercontent.com" "sts.amazonaws.com"

echo "== Buckets"
ensure_bucket qmath-prod-offsite
run s3api put-bucket-lifecycle-configuration --bucket qmath-prod-offsite --lifecycle-configuration "file://$HERE/s3-offsite-lifecycle.json"
ensure_bucket qmath-prod-audit lock s3-audit-bucket-policy.json
run s3api put-bucket-lifecycle-configuration --bucket qmath-prod-audit --lifecycle-configuration "file://$HERE/s3-audit-lifecycle.json"
if [[ "${QMATH_CONFIRM_OBJECT_LOCK:-}" == "yes" ]]; then
  run s3api put-object-lock-configuration --bucket qmath-prod-audit --object-lock-configuration "file://$HERE/s3-audit-object-lock.json"
else
  echo "Skipping Object Lock default retention (COMPLIANCE is irreversible); set QMATH_CONFIRM_OBJECT_LOCK=yes to apply."
fi

echo "== Roles"
ensure_role qmath-prod-web-runtime vercel-oidc-trust-prod-web.json bedrock-invoke-eu.json audit-ledger-access.json
ensure_role qmath-prod-admin-runtime vercel-oidc-trust-prod-admin.json audit-ledger-access.json
ensure_role qmath-dev-web-runtime vercel-oidc-trust-dev-web.json bedrock-invoke-eu.json
ensure_role qmath-gh-ai-eval github-ai-eval-trust.json bedrock-invoke-eu.json
ensure_role qmath-gh-offsite-backup github-db-backup-trust.json offsite-backup-write.json

echo "== Budgets"
ensure_budget budget-bedrock.json qmath-bedrock-monthly
ensure_budget budget-account-total.json qmath-aws-account-monthly

echo "== Service control policies"
if [[ -n "${QMATH_SCP_TARGET_ID:-}" ]]; then
  ensure_scp qmath-bedrock-eu-only scp-bedrock-eu-only.json "$QMATH_SCP_TARGET_ID"
  ensure_scp qmath-region-lock scp-region-lock.json "$QMATH_SCP_TARGET_ID"
  ensure_scp qmath-no-long-lived-keys scp-no-long-lived-keys.json "$QMATH_SCP_TARGET_ID"
else
  echo "QMATH_SCP_TARGET_ID not set: skipping SCPs (standalone account; record this in the DPIA)."
fi

echo "Done."
