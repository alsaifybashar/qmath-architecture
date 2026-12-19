// Fixtures for .semgrep.yml. Run: semgrep --test --config .semgrep.yml .semgrep/tests/rules.ts
// (a single target file is required: semgrep --test with a config file and a directory target crashes).
// All values are synthetic.
declare const env: any;

// ---- qmath-hardcoded-aws-account-id ----
// ruleid: qmath-hardcoded-aws-account-id
const arn = "arn:aws:iam::000000000000:role/x";
// ok: qmath-hardcoded-aws-account-id
const arn2 = env.BEDROCK_ROLE_ARN;

// ---- qmath-non-eu-region-literal ----
// ruleid: qmath-non-eu-region-literal
const r1 = "eu-west-1";
// ruleid: qmath-non-eu-region-literal
const r2 = "ap-southeast-2";
// ruleid: qmath-non-eu-region-literal
const r3 = "us-east-1";
// ok: qmath-non-eu-region-literal
const r4 = "eu-north-1";
// ok: qmath-non-eu-region-literal
const r5 = "eu-central-1";

// ---- qmath-bedrock-non-eu-inference-profile ----
// ruleid: qmath-bedrock-non-eu-inference-profile
const m1 = "anthropic.claude-sonnet-4-5-20250929-v1:0";
// ruleid: qmath-bedrock-non-eu-inference-profile
const m2 = "us.anthropic.claude-sonnet-4-5-20250929-v1:0";
// ruleid: qmath-bedrock-non-eu-inference-profile
const m3 = "global.amazon.nova-pro-v1:0";
// ok: qmath-bedrock-non-eu-inference-profile
const m4 = "eu.anthropic.claude-sonnet-4-5-20250929-v1:0";

// ---- qmath-no-eval ----
// ruleid: qmath-no-eval
eval("1 + 1");
// ruleid: qmath-no-eval
const f1 = new Function("return 1");
// ok: qmath-no-eval
const f2 = JSON.parse("1");

// ---- qmath-no-console-in-services ----
// ruleid: qmath-no-console-in-services
console.log("user signed in");
// ok: qmath-no-console-in-services
const logged = JSON.stringify({ event: "signed-in" });

void [arn, arn2, r1, r2, r3, r4, m1, m2, m3, m4, f1, f2, logged];
