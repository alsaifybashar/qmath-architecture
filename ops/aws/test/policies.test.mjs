import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
const load = (name) => JSON.parse(readFileSync(join(dir, name), "utf8"));
const raw = (name) => readFileSync(join(dir, name), "utf8");

const EU_BEDROCK_REGIONS = ["eu-central-1", "eu-north-1", "eu-south-1", "eu-south-2", "eu-west-1", "eu-west-3"];
const HOME = "eu-north-1";
const BAD_PROFILE_PREFIXES = ["global.", "us.", "apac.", "us-gov."];
const REGION_RE = /\b(?:us|us-gov|eu|ap|sa|ca|me|af|il|mx)-[a-z]+-\d\b/g;

const isPolicy = (doc) => Array.isArray(doc.Statement);
const policies = files.map((f) => [f, load(f)]).filter(([, d]) => isPolicy(d));
const arr = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const statements = (doc, effect) => doc.Statement.filter((s) => s.Effect === effect);
const allows = policies.flatMap(([f, d]) => statements(d, "Allow").map((s) => [f, s]));
const trustFiles = files.filter((f) => /oidc-trust|-trust\.json$/.test(f));
const permissionFiles = policies.map(([f]) => f).filter((f) => !trustFiles.includes(f) && !f.startsWith("scp-") && !f.startsWith("s3-"));

test("every JSON file parses and every policy uses the 2012-10-17 version", () => {
  assert.ok(files.length > 10);
  for (const [f, d] of policies) assert.equal(d.Version, "2012-10-17", f);
});

test("no real account ID, key or secret is committed", () => {
  for (const f of files) {
    const text = raw(f);
    assert.doesNotMatch(text, /(?<![\w:])\d{12}(?![\w])/, `${f} has a 12-digit number`);
    assert.doesNotMatch(text, /\b(AKIA|ASIA)[A-Z0-9]{12,}\b/, `${f} has an access key id`);
    assert.doesNotMatch(text, /aws_secret_access_key/i, f);
  }
  for (const f of ["bedrock-invoke-eu.json", "vercel-oidc-trust-prod-web.json", "github-ai-eval-trust.json"]) {
    assert.match(raw(f), /<BEDROCK_ACCOUNT_ID>/, f);
  }
});

test("Allow statements name exact actions: no wildcard, no NotAction, no NotResource", () => {
  assert.ok(allows.length > 0);
  for (const [f, s] of allows) {
    assert.equal(s.NotAction, undefined, `${f} ${s.Sid}`);
    assert.equal(s.NotResource, undefined, `${f} ${s.Sid}`);
    assert.equal(s.NotPrincipal, undefined, `${f} ${s.Sid}`);
    for (const a of arr(s.Action)) {
      assert.doesNotMatch(a, /\*/, `${f} ${s.Sid} action ${a}`);
      assert.match(a, /^[a-z0-9-]+:[A-Za-z]+$/, `${f} ${s.Sid} action ${a}`);
    }
    for (const r of arr(s.Resource)) assert.notEqual(r, "*", `${f} ${s.Sid} resource *`);
  }
});

test("Allow statements never grant the long-lived credential actions", () => {
  const banned = /^(iam:(CreateAccessKey|CreateUser|CreateServiceSpecificCredential|CreateLoginProfile)|bedrock:(CreateServiceSpecificCredential|CallWithBearerToken)|sts:GetSessionToken)$/;
  for (const [f, s] of allows) for (const a of arr(s.Action)) assert.doesNotMatch(a, banned, `${f} ${a}`);
});

test("Bedrock permissions: only invoke-style actions on eu. inference profiles in eu-north-1", () => {
  const doc = load("bedrock-invoke-eu.json");
  const invokeActions = new Set(["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream", "bedrock:Converse", "bedrock:ConverseStream"]);
  const profiles = [];
  for (const s of statements(doc, "Allow")) {
    for (const a of arr(s.Action)) assert.ok(invokeActions.has(a) || a === "bedrock:ApplyGuardrail", a);
    for (const r of arr(s.Resource)) {
      const m = /^arn:aws:bedrock:([a-z0-9-]*):([^:]*):(.+)$/.exec(r);
      assert.ok(m, r);
      const [, region, account, rest] = m;
      if (rest.startsWith("foundation-model/")) {
        assert.ok(EU_BEDROCK_REGIONS.includes(region), `foundation-model region ${region}`);
        assert.equal(account, "");
        assert.match(rest, /^foundation-model\/(anthropic\.|amazon\.nova-micro-|amazon\.nova-2-lite-)/);
        const cond = s.Condition?.StringLike?.["bedrock:InferenceProfileArn"];
        assert.equal(cond, `arn:aws:bedrock:${HOME}:<BEDROCK_ACCOUNT_ID>:inference-profile/eu.*`, "foundation models only through an eu. profile");
      } else {
        assert.equal(region, HOME, r);
        assert.equal(account, "<BEDROCK_ACCOUNT_ID>");
        if (rest.startsWith("inference-profile/")) profiles.push(rest);
        else assert.match(rest, /^guardrail\//, r);
      }
    }
  }
  assert.ok(profiles.some((p) => p === "inference-profile/eu.anthropic.*"));
  for (const p of profiles) assert.match(p, /^inference-profile\/eu\.(anthropic\.|amazon\.nova-micro-|amazon\.nova-2-lite-)/, p);
  for (const p of profiles) for (const bad of BAD_PROFILE_PREFIXES) assert.ok(!p.startsWith(`inference-profile/${bad}`), p);
});

test("the Bedrock role policy also explicitly denies non-eu inference profiles", () => {
  const deny = statements(load("bedrock-invoke-eu.json"), "Deny").flatMap((s) => arr(s.Resource));
  for (const bad of BAD_PROFILE_PREFIXES) assert.ok(deny.some((r) => r.endsWith(`inference-profile/${bad}*`)), bad);
});

test("EU-only Bedrock SCP denies global, us and apac profiles and Bedrock long-lived credentials", () => {
  const doc = load("scp-bedrock-eu-only.json");
  assert.equal(statements(doc, "Allow").length, 0);
  const denied = statements(doc, "Deny").flatMap((s) => arr(s.Resource));
  for (const bad of BAD_PROFILE_PREFIXES) assert.ok(denied.some((r) => r.endsWith(`inference-profile/${bad}*`)), bad);
  const notResource = statements(doc, "Deny").flatMap((s) => arr(s.NotResource));
  assert.ok(notResource.length > 0);
  for (const r of notResource) {
    for (const bad of BAD_PROFILE_PREFIXES) assert.ok(!r.includes(`inference-profile/${bad}`), r);
    assert.match(r, /inference-profile\/eu\.\*$|application-inference-profile\/\*$|foundation-model\/\*$/, r);
  }
  const actions = statements(doc, "Deny").flatMap((s) => arr(s.Action));
  assert.ok(actions.includes("bedrock:CreateServiceSpecificCredential"));
  assert.ok(actions.includes("bedrock:InvokeModel*") && actions.includes("bedrock:Converse*"));
});

test("region-lock SCP confines everything to eu-north-1 and Bedrock to the six EU destination regions", () => {
  const [home, bedrock] = statements(load("scp-region-lock.json"), "Deny");
  assert.deepEqual(arr(home.Condition.StringNotEquals["aws:RequestedRegion"]), [HOME]);
  assert.ok(arr(home.NotAction).includes("bedrock:InvokeModel*"), "invoke is carved out so the bedrock statement governs it");
  assert.deepEqual([...arr(bedrock.Condition.StringNotEquals["aws:RequestedRegion"])].sort(), EU_BEDROCK_REGIONS);
  assert.ok(!raw("scp-region-lock.json").includes("us-east-1"));
});

test("no-long-lived-keys SCP denies access keys and Bedrock API keys", () => {
  const actions = statements(load("scp-no-long-lived-keys.json"), "Deny").flatMap((s) => arr(s.Action));
  for (const a of ["iam:CreateAccessKey", "iam:CreateServiceSpecificCredential", "bedrock:CreateServiceSpecificCredential", "bedrock:CallWithBearerToken"]) {
    assert.ok(actions.includes(a), a);
  }
});

test("no policy mentions a region outside the EU destination list, and wildcard regions only appear in Deny statements", () => {
  for (const f of files) {
    for (const region of raw(f).match(REGION_RE) ?? []) assert.ok(EU_BEDROCK_REGIONS.includes(region), `${f}: ${region}`);
  }
  for (const [f, s] of allows) {
    for (const r of arr(s.Resource)) assert.doesNotMatch(r, /^arn:aws:[a-z0-9-]+:\*/, `${f} ${r}`);
    assert.doesNotMatch(JSON.stringify(s.Condition ?? {}), /aws:RequestedRegion/, f);
  }
  const nonBedrockEu = permissionFiles.filter((f) => f !== "bedrock-invoke-eu.json");
  for (const f of nonBedrockEu) {
    for (const region of raw(f).match(REGION_RE) ?? []) assert.equal(region, HOME, f);
  }
});

test("every trust policy is web-identity federation from one named OIDC provider, no AWS principals, no wildcard subjects", () => {
  assert.ok(trustFiles.length === 5);
  for (const f of trustFiles) {
    const doc = load(f);
    assert.equal(doc.Statement.length, 1, f);
    const s = doc.Statement[0];
    assert.equal(s.Effect, "Allow");
    assert.equal(s.Action, "sts:AssumeRoleWithWebIdentity", f);
    assert.deepEqual(Object.keys(s.Principal), ["Federated"], f);
    assert.match(s.Principal.Federated, /^arn:aws:iam::<BEDROCK_ACCOUNT_ID>:oidc-provider\/(oidc\.vercel\.com\/<VERCEL_TEAM_SLUG>|token\.actions\.githubusercontent\.com)$/, f);
    assert.ok(Object.keys(s.Condition).every((k) => ["StringEquals", "StringLike"].includes(k)), f);
    assert.ok(s.Condition.StringEquals, f);
    for (const [k, v] of Object.entries(s.Condition.StringLike ?? {})) {
      assert.equal(k, "token.actions.githubusercontent.com:job_workflow_ref", `${f}: StringLike only for the workflow ref`);
      for (const x of arr(v)) assert.match(x, /^alsaifybashar\/qmath-architecture\/\.github\/workflows\/[a-z-]+\.yml@refs\/\*$/, `${f} ${x}`);
    }
    const entries = Object.entries(s.Condition.StringEquals);
    const aud = entries.find(([k]) => k.endsWith(":aud"));
    const sub = entries.find(([k]) => k.endsWith(":sub"));
    assert.ok(aud && sub, f);
    for (const v of arr(sub[1])) assert.doesNotMatch(v, /[*?]/, `${f} ${v}`);
    const expected = f.startsWith("github-db-backup") ? 5 : f.startsWith("github-") ? 4 : 2;
    assert.equal(entries.length, expected, f);
    if (f.startsWith("github-")) {
      assert.equal(s.Condition.StringEquals["token.actions.githubusercontent.com:repository_id"], "1478414901", f);
      assert.equal(s.Condition.StringEquals["token.actions.githubusercontent.com:repository_owner_id"], "135858373", f);
    }
  }
});

test("Vercel roles are pinned per project and environment", () => {
  const subs = (f) => arr(Object.entries(load(f).Statement[0].Condition.StringEquals).find(([k]) => k.endsWith(":sub"))[1]);
  assert.deepEqual(subs("vercel-oidc-trust-prod-web.json"), ["owner:<VERCEL_TEAM_SLUG>:project:qmath-web-prod:environment:production"]);
  assert.deepEqual(subs("vercel-oidc-trust-prod-admin.json"), ["owner:<VERCEL_TEAM_SLUG>:project:qmath-admin-prod:environment:production"]);
  assert.deepEqual(subs("vercel-oidc-trust-dev-web.json"), ["owner:<VERCEL_TEAM_SLUG>:project:qmath-web:environment:preview"], "no Vercel development tokens: they can be pulled to laptops");
  for (const f of trustFiles.filter((x) => x.startsWith("vercel-"))) {
    const aud = Object.entries(load(f).Statement[0].Condition.StringEquals).find(([k]) => k.endsWith(":aud"))[1];
    assert.equal(aud, "https://vercel.com/<VERCEL_TEAM_SLUG>", f);
  }
});

test("only ai-golden-set and db-backup can be assumed from GitHub Actions, from this repository only", () => {
  const gh = trustFiles.filter((f) => f.startsWith("github-"));
  assert.deepEqual(gh.sort(), ["github-ai-eval-trust.json", "github-db-backup-trust.json"]);
  const subs = (f) => arr(load(f).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"]);
  assert.deepEqual(subs("github-ai-eval-trust.json"), ["repo:alsaifybashar@135858373/qmath-architecture@1478414901:environment:ai-eval"], "only jobs in the ai-eval GitHub environment");
  assert.deepEqual(subs("github-db-backup-trust.json").sort(), [
    "repo:alsaifybashar@135858373/qmath-architecture@1478414901:environment:dev-backup",
    "repo:alsaifybashar@135858373/qmath-architecture@1478414901:environment:prod-backup",
  ], "only the db-backup.yml jobs, in their own environments (no required reviewers, main only)");
  for (const f of gh) {
    assert.equal(load(f).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:aud"], "sts.amazonaws.com");
  }
  const ref = "token.actions.githubusercontent.com:job_workflow_ref";
  assert.equal(load("github-db-backup-trust.json").Statement[0].Condition.StringEquals[ref], "alsaifybashar/qmath-architecture/.github/workflows/db-backup.yml@refs/heads/main");
  assert.equal(load("github-ai-eval-trust.json").Statement[0].Condition.StringLike, undefined);
});

test("role to policy wiring in setup.sh follows least privilege", () => {
  const script = raw("setup.sh");
  const roles = Object.fromEntries(
    [...script.matchAll(/^ensure_role (\S+) (\S+\.json)((?: \S+\.json)*)$/gm)].map((m) => [m[1], { trust: m[2], perms: m[3].trim().split(/\s+/).filter(Boolean) }]),
  );
  assert.deepEqual(Object.keys(roles).sort(), [
    "qmath-dev-web-runtime",
    "qmath-gh-ai-eval",
    "qmath-gh-offsite-backup",
    "qmath-prod-admin-runtime",
    "qmath-prod-web-runtime",
  ]);
  assert.deepEqual(roles["qmath-gh-offsite-backup"].perms, ["offsite-backup-write.json"]);
  assert.deepEqual(roles["qmath-gh-ai-eval"].perms, ["bedrock-invoke-eu.json"]);
  assert.deepEqual(roles["qmath-dev-web-runtime"].perms, ["bedrock-invoke-eu.json"]);
  assert.ok(!roles["qmath-prod-admin-runtime"].perms.includes("bedrock-invoke-eu.json"), "only the tutor (web) calls Bedrock (ADR-0015)");
  assert.ok(roles["qmath-prod-web-runtime"].perms.includes("bedrock-invoke-eu.json"));
  for (const r of Object.values(roles)) {
    assert.ok(files.includes(r.trust), r.trust);
    for (const p of r.perms) assert.ok(files.includes(p), p);
  }
  assert.ok(roles["qmath-dev-web-runtime"].perms.every((p) => p !== "audit-ledger-access.json"), "dev must not touch the prod audit bucket");
});

test("off-site backup role can only add objects to the off-site bucket", () => {
  const [s, ...rest] = load("offsite-backup-write.json").Statement;
  assert.equal(rest.length, 0);
  assert.deepEqual(arr(s.Action).sort(), ["s3:AbortMultipartUpload", "s3:PutObject"]);
  assert.deepEqual(arr(s.Resource), ["arn:aws:s3:::qmath-prod-offsite/pg_dump/*"]);
  assert.equal(s.Condition.StringEquals["s3:ResourceAccount"], "<BEDROCK_ACCOUNT_ID>", "never write to a same-named bucket in another account");
});

test("audit and ledger access is write-only on audit/ and erasure-ledger/, read only on the ledger", () => {
  const doc = load("audit-ledger-access.json");
  const bySid = Object.fromEntries(doc.Statement.map((s) => [s.Sid, s]));
  assert.deepEqual(arr(bySid.AuditAndLedgerWriteOnly.Action).sort(), ["s3:PutObject", "s3:PutObjectRetention"]);
  assert.deepEqual(arr(bySid.AuditAndLedgerWriteOnly.Resource).sort(), [
    "arn:aws:s3:::qmath-prod-audit/audit/*",
    "arn:aws:s3:::qmath-prod-audit/erasure-ledger/*",
  ]);
  assert.deepEqual(arr(bySid.LedgerReadForReplay.Resource), ["arn:aws:s3:::qmath-prod-audit/erasure-ledger/*"]);
  const all = doc.Statement.flatMap((s) => arr(s.Action));
  for (const a of all) assert.doesNotMatch(a, /Delete|Bypass|PutBucket|PutLifecycle/i, a);
  for (const st of doc.Statement) assert.equal(st.Condition.StringEquals["s3:ResourceAccount"], "<BEDROCK_ACCOUNT_ID>", st.Sid);
});

test("off-site bucket lifecycle expires after 35 days and cleans up multipart uploads", () => {
  const rules = load("s3-offsite-lifecycle.json").Rules;
  const main = rules.find((r) => r.Expiration?.Days);
  assert.equal(main.Status, "Enabled");
  assert.equal(main.Expiration.Days, 35);
  assert.ok(main.NoncurrentVersionExpiration.NoncurrentDays >= 35, "an overwritten dump stays recoverable for the full backup window");
  assert.ok(main.AbortIncompleteMultipartUpload.DaysAfterInitiation <= 7);
  for (const r of rules) assert.equal(r.Status, "Enabled");
});

test("buckets block public access, encrypt by default, require TLS and lock the audit bucket in COMPLIANCE mode", () => {
  const block = load("s3-public-access-block.json");
  assert.deepEqual(Object.values(block), [true, true, true, true]);
  assert.equal(load("s3-default-encryption.json").Rules[0].ApplyServerSideEncryptionByDefault.SSEAlgorithm, "AES256");
  const tls = load("s3-deny-insecure-transport.json").Statement[0];
  assert.equal(tls.Effect, "Deny");
  assert.equal(tls.Condition.Bool["aws:SecureTransport"], "false");
  const lock = load("s3-audit-object-lock.json");
  assert.equal(lock.Rule.DefaultRetention.Mode, "COMPLIANCE");
  assert.equal(lock.Rule.DefaultRetention.Days, 100, "the default fits the erasure ledger (README §11.5); audit copies set 2 years per object");
  const audit = load("s3-audit-bucket-policy.json").Statement;
  assert.ok(audit.some((st) => st.Effect === "Deny" && st.Condition?.Bool?.["aws:SecureTransport"] === "false"));
  assert.ok(audit.some((st) => st.Effect === "Deny" && st.Condition?.NumericLessThan?.["s3:object-lock-remaining-retention-days"] === "730"));
  assert.ok(audit.some((st) => st.Effect === "Deny" && st.Condition?.Null?.["s3:object-lock-remaining-retention-days"] === "true"));
  const rules = Object.fromEntries(load("s3-audit-lifecycle.json").Rules.filter((r) => r.Filter.Prefix).map((r) => [r.Filter.Prefix, r.Expiration.Days]));
  assert.deepEqual(rules, { "erasure-ledger/": 101, "audit/": 731 });
});

test("Bedrock budget is monthly USD 132 with email alerts at 80 % and 100 % and a forecast alert", () => {
  const b = load("budget-bedrock.json");
  assert.equal(b.TimeUnit, "MONTHLY");
  assert.equal(b.BudgetLimit.Amount, "132");
  assert.equal(b.BudgetLimit.Unit, "USD");
  assert.equal(b.CostFilters, undefined, "Claude is billed under Marketplace service names, so the budget covers the whole account");
  const n = files.filter((f) => f.startsWith("budget-notification-")).map(load);
  const key = (x) => `${x.NotificationType}:${x.Threshold}`;
  assert.deepEqual(n.map(key).sort(), ["ACTUAL:100", "ACTUAL:80", "FORECASTED:100"]);
  for (const x of n) assert.equal(x.ThresholdType, "PERCENTAGE");
  const subs = load("budget-subscribers.json");
  assert.deepEqual(subs.map((s) => s.SubscriptionType), ["EMAIL"]);
  assert.equal(subs[0].Address, "<ALERT_EMAIL>");
  const total = load("budget-account-total.json");
  assert.equal(total.TimeUnit, "MONTHLY");
  assert.equal(total.CostFilters, undefined);
  assert.ok(Number(total.BudgetLimit.Amount) > Number(b.BudgetLimit.Amount));
});
