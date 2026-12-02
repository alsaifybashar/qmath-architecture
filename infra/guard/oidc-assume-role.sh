#!/usr/bin/env bash
# Assume an AWS role from a GitHub Actions OIDC token without third-party actions (ADR-0023: no
# long-lived keys). Exports AWS_* credentials to later steps through $GITHUB_ENV.
#   ROLE_ARN=arn:aws:iam::<acct>:role/qmath-gh-plan oidc-assume-role.sh
# The calling job needs `permissions: id-token: write`.
set -euo pipefail

: "${ROLE_ARN:?ROLE_ARN is required}"
: "${ACTIONS_ID_TOKEN_REQUEST_URL:?job needs permissions: id-token: write}"
: "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:?job needs permissions: id-token: write}"

token="$(curl -fsS -H "Authorization: bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}" \
  "${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=sts.amazonaws.com" | jq -r .value)"
echo "::add-mask::${token}"

creds="$(aws sts assume-role-with-web-identity \
  --region eu-north-1 \
  --role-arn "$ROLE_ARN" \
  --role-session-name "gh-ci-${GITHUB_RUN_ID:-local}" \
  --web-identity-token "$token" \
  --duration-seconds 3600 \
  --query Credentials --output json)"

for field in AccessKeyId SecretAccessKey SessionToken; do
  echo "::add-mask::$(jq -r ".${field}" <<<"$creds")"
done
{
  echo "AWS_ACCESS_KEY_ID=$(jq -r .AccessKeyId <<<"$creds")"
  echo "AWS_SECRET_ACCESS_KEY=$(jq -r .SecretAccessKey <<<"$creds")"
  echo "AWS_SESSION_TOKEN=$(jq -r .SessionToken <<<"$creds")"
  echo "AWS_REGION=eu-north-1"
  echo "AWS_DEFAULT_REGION=eu-north-1"
} >> "$GITHUB_ENV"
