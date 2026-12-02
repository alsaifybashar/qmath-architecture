// Fixtures for .semgrep.yml. Run: semgrep --test --config .semgrep.yml infra/guard/tests/semgrep/rules.ts
// (a single target file is required: semgrep --test with a config file and a directory target crashes).
// qmath-no-console-in-services only applies under services/, so it cannot be exercised from here.
// All values are synthetic.
declare const cdk: any;

declare const Fn: any;
declare const out: any;
declare const stack: any;
declare const client: any;

// ---- qmath-no-cfn-import-value ----
// ruleid: qmath-no-cfn-import-value
const a = Fn.importValue("Other:ExportName");
// ruleid: qmath-no-cfn-import-value
const b = cdk.Fn.importValue("Other:ExportName");
// ruleid: qmath-no-cfn-import-value
const c = cdk.Fn.importListValue("Other:ExportList", 2);
// ok: qmath-no-cfn-import-value
const d = Fn.join("-", ["a", "b"]);

// ---- qmath-no-cfn-export-name ----
// ruleid: qmath-no-cfn-export-name
const o1 = { value: "x", exportName: "Shared" };
// ok: qmath-no-cfn-export-name
const o2 = { value: "x", description: "not exported" };

// ---- qmath-iam-wildcard-action ----
// ruleid: qmath-iam-wildcard-action
const p1 = { actions: ["dynamodb:*"], resources: ["arn:x"] };
// ruleid: qmath-iam-wildcard-action
const p2 = { actions: ["*"], resources: ["arn:x"] };
// ok: qmath-iam-wildcard-action
const p3 = { actions: ["dynamodb:GetItem"], resources: ["arn:x"] };

// ---- qmath-hardcoded-aws-account-id ----
// ruleid: qmath-hardcoded-aws-account-id
const arn = "arn:aws:iam::000000000000:role/x";
// ok: qmath-hardcoded-aws-account-id
const arn2 = `arn:aws:iam::${stack.account}:role/x`;

// ---- qmath-non-eu-region-literal ----
// ruleid: qmath-non-eu-region-literal
const r1 = "eu-west-1";
// ruleid: qmath-non-eu-region-literal
const r2 = "ap-southeast-2";
// ok: qmath-non-eu-region-literal
const r3 = "eu-north-1";
// ok: qmath-non-eu-region-literal
const r4 = "us-east-1";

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

void [a, b, c, d, o1, o2, p1, p2, p3, arn, arn2, r1, r2, r3, r4, m1, m2, m3, m4, f1, f2, out, client];
