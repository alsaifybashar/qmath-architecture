import { strict as assert } from "node:assert";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(dir, "setup.sh");
const ACCOUNT = "123456789012";

function stubAws(existing, { arn = `arn:aws:sts::${ACCOUNT}:assumed-role/AWSReservedSSO_Admin/dev`, foreignBucket = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "aws-stub-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "calls.log");
  const stub = `#!/usr/bin/env bash
echo "$*" >> "${log}"
case "$1 $2" in
  "sts get-caller-identity")
    case "$*" in *Arn*) echo "${arn}";; *) echo "${ACCOUNT}";; esac
    exit 0;;
  "s3api head-bucket")
    if [ "${foreignBucket ? 1 : 0}" = "1" ]; then echo "An error occurred (403) when calling the HeadBucket operation: Forbidden" >&2; exit 254; fi
    if [ "${existing ? 1 : 0}" = "1" ]; then exit 0; fi
    echo "An error occurred (404) when calling the HeadBucket operation: Not Found" >&2; exit 254;;
esac
case "$2" in
  list-role-policies) echo "bedrock-invoke-eu stale-policy"; exit 0;;
  get-*|head-*|describe-*)
    if [ "${existing ? 1 : 0}" = "1" ]; then exit 0; fi
    echo "NoSuchEntity" >&2; exit 254;;
  create-notification)
    if [ "${existing ? 1 : 0}" = "1" ]; then echo "DuplicateRecordException" >&2; exit 254; fi
    exit 0;;
esac
exit 0
`;
  writeFileSync(join(bin, "aws"), stub);
  chmodSync(join(bin, "aws"), 0o755);
  return { bin, log };
}

function run(existing, env = {}, stub = {}) {
  const { bin, log } = stubAws(existing, stub);
  const r = spawnSync("bash", [script], {
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: process.env.HOME,
      BEDROCK_ACCOUNT_ID: ACCOUNT,
      VERCEL_TEAM_SLUG: "qmath-test",
      ALERT_EMAIL: "owner@example.com",
      ...env,
    },
  });
  let calls = [];
  try {
    calls = readFileSync(log, "utf8").trim().split("\n");
  } catch {}
  return { ...r, calls };
}

test("setup.sh passes bash -n", () => {
  const r = spawnSync("bash", ["-n", script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("setup.sh never creates IAM users or access keys and never calls another region", () => {
  const text = readFileSync(script, "utf8");
  assert.doesNotMatch(text, /create-access-key|create-user\b|create-login-profile|create-service-specific-credential/);
  const regions = [...text.matchAll(/--region[ =]"?([^\s"]+)/g)].map((m) => m[1]);
  for (const line of text.split("\n")) {
    const m = /--region[ =]"?([^\s"]+)/.exec(line);
    if (!m || m[1] === "$REGION") continue;
    assert.match(line, /organizations/, `only the Organizations API is global: ${line}`);
    assert.equal(m[1], "us-east-1");
  }
  assert.ok(regions.length > 0);
  assert.match(text, /REGION="eu-north-1"/);
});

test("fresh account: creates providers, roles, buckets and budgets in eu-north-1 with rendered policies", () => {
  const r = run(false);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const joined = r.calls.join("\n");
  assert.equal(r.calls.filter((c) => c.startsWith("iam create-open-id-connect-provider")).length, 2);
  assert.equal(r.calls.filter((c) => c.startsWith("iam create-role")).length, 5);
  assert.equal(r.calls.filter((c) => c.startsWith("s3api create-bucket")).length, 2);
  assert.match(joined, /create-budget .*--budget file:/);
  assert.match(joined, /oidc\.vercel\.com\/qmath-test/);
  assert.match(joined, /--max-session-duration 3600/);
  assert.ok(r.calls.filter((c) => c.startsWith("s3api create-bucket")).every((c) => c.includes("LocationConstraint=eu-north-1")));
  assert.ok(r.calls.some((c) => c.startsWith("s3api create-bucket") && c.includes("--object-lock-enabled-for-bucket")));
  assert.ok(!r.calls.some((c) => c.includes("organizations")), "no SCP calls without a target id");
  assert.ok(!r.calls.some((c) => c.includes("put-object-lock-configuration")), "COMPLIANCE lock needs explicit confirmation");
  assert.match(r.stdout, /Skipping Object Lock/);
});

test("second run is idempotent: nothing is created twice", () => {
  const r = run(true);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  for (const c of r.calls) {
    assert.doesNotMatch(c, /^(iam create-open-id-connect-provider|iam create-role|s3api create-bucket|budgets create-budget|organizations create-policy)/, c);
  }
  assert.equal(r.calls.filter((c) => c.startsWith("iam update-assume-role-policy")).length, 5);
  assert.equal(r.calls.filter((c) => c.startsWith("iam put-role-policy")).length, 6);
  assert.equal(r.calls.filter((c) => c.startsWith("budgets update-budget")).length, 2);
});

test("SCPs and Object Lock are applied only when asked for", () => {
  const r = run(false, { QMATH_SCP_TARGET_ID: ACCOUNT, QMATH_CONFIRM_OBJECT_LOCK: "yes" });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(r.calls.filter((c) => c.includes("organizations create-policy")).length, 3);
  assert.ok(r.calls.every((c) => !c.includes("organizations") || c.includes("--region us-east-1")));
  assert.ok(r.calls.some((c) => c.includes("put-object-lock-configuration")));
});

test("setup.sh rejects bad input and long-lived keys before calling AWS", () => {
  for (const env of [
    { BEDROCK_ACCOUNT_ID: "12345" },
    { VERCEL_TEAM_SLUG: "Bad Slug" },
    { ALERT_EMAIL: "not-an-email" },
    { AWS_ACCESS_KEY_ID: "AKIAEXAMPLEEXAMPLE00" },
  ]) {
    const r = run(false, env);
    assert.equal(r.status, 2, JSON.stringify(env));
    assert.equal(r.calls.length, 0, JSON.stringify(env));
  }
});

test("setup.sh refuses credentials from another account", () => {
  const r = run(false, { BEDROCK_ACCOUNT_ID: "999999999999" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /different account/);
  assert.ok(r.calls.every((c) => c.startsWith("sts get-caller-identity")));
});

test("existing roles lose inline policies that are no longer listed", () => {
  const r = run(true);
  const del = r.calls.filter((c) => c.startsWith("iam delete-role-policy"));
  assert.equal(del.filter((c) => c.endsWith("--policy-name stale-policy")).length, 5);
  const roles = del.filter((c) => c.endsWith("--policy-name bedrock-invoke-eu")).map((c) => /--role-name (\S+)/.exec(c)[1]).sort();
  assert.deepEqual(roles, ["qmath-gh-offsite-backup", "qmath-prod-admin-runtime"]);
});

test("dry run prints mutating commands and still passes", () => {
  const r = run(false, { DRY_RUN: "1" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DRY_RUN: aws iam create-role/);
  assert.ok(!r.calls.some((c) => c.startsWith("iam create-role")));
});

test("dry run with SCPs never shows a captured DRY_RUN line as a policy id", () => {
  const r = run(false, { DRY_RUN: "1", QMATH_SCP_TARGET_ID: ACCOUNT });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`--policy-id <new-policy-id> --target-id ${ACCOUNT}`));
});

test("setup.sh refuses an SCP target other than the Bedrock account", () => {
  const r = run(false, { QMATH_SCP_TARGET_ID: "r-abcd" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /must be the Bedrock account/);
  assert.equal(r.calls.length, 0);
});

test("setup.sh refuses IAM user credentials even without AKIA in the environment", () => {
  const r = run(false, {}, { arn: `arn:aws:iam::${ACCOUNT}:user/someone` });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /assumed role/);
  assert.ok(!r.calls.some((c) => c.startsWith("iam ")));
});

test("setup.sh stops before creating roles when a bucket name belongs to another account", () => {
  const r = run(false, {}, { foreignBucket: true });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /not owned by account/);
  assert.ok(!r.calls.some((c) => c.startsWith("iam create-role") || c.startsWith("s3api create-bucket")));
});

test("the audit bucket gets the retention-enforcing bucket policy and lifecycle", () => {
  const r = run(false);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.calls.some((c) => c.startsWith("s3api put-bucket-lifecycle-configuration --bucket qmath-prod-audit")));
  const firstRole = r.calls.findIndex((c) => c.startsWith("iam create-role"));
  const lastBucket = r.calls.map((c) => c.startsWith("s3api create-bucket")).lastIndexOf(true);
  assert.ok(lastBucket < firstRole, "buckets exist before roles that can write to them");
});
