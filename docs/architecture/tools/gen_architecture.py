#!/usr/bin/env python3
"""Generates docs/architecture/qmath-aws-architecture.drawio (10 pages).

Run:  python3 docs/architecture/tools/gen_architecture.py
Source of truth for the content: docs/architecture/README.md, adr/, contracts/.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from drawio_lib import Page, write  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), "..", "qmath-aws-architecture.drawio")
pages = []


# =============================================================================
# 1. System overview
# =============================================================================
p = Page("1 System overview", 1820, 1180)
p.title("Qmath — AWS architecture: system overview",
        "Prod account, eu-north-1 (dev mirrors it). Serverless-first, no VPC, one CDK stack pair per module. "
        "Student data stays in eu-north-1; AI inference stays in the EU.")
p.users("u_stu", "Students<br>(desktop browser)", 60, 230)
p.users("u_adm", "Admins / editors<br>(allow-listed IPs)", 60, 720)
p.ext("x_idp", "Google · Microsoft · Apple<br>(OIDC / social IdPs)", 20, 420, 140, 50)
p.ext("x_stripe", "Stripe<br>(Checkout, Portal, webhooks)", 20, 560, 140, 50)

p.group("cloud", "AWS Cloud — qmath-prod account", 190, 80, 1610, 1080, "cloud")
p.zone("edge", "Global edge (us-east-1 control plane)", 210, 120, 210, 1020, "purple", "cloud")
p.icon("r53", "route53", "Route 53<br>qmath.&lt;tld&gt;", 291, 165, "edge")
p.icon("cf_app", "cloudfront", "CloudFront app.qmath<br>(flat-rate Pro plan)", 291, 300, "edge")
p.icon("waf", "waf", "AWS WAF web ACLs<br>student · admin", 291, 450, "edge")
p.icon("cf_adm", "cloudfront", "CloudFront admin.qmath", 291, 740, "edge")
p.icon("acm", "acm", "ACM certificates", 291, 880, "edge")
p.icon("shield", "shield", "Shield Standard", 291, 1000, "edge")

p.group("reg", "eu-north-1 (Stockholm)", 440, 120, 1340, 1020, "region", "cloud")
p.zone("plane_s", "Student plane", 460, 160, 1300, 480, "green", "reg")
p.icon("cog_s", "cognito", "Cognito user pool<br>students (Essentials)", 500, 200, "plane_s")
p.icon("api_h", "apigw", "API Gateway<br>9 HTTP APIs (JWT)<br>origin-api custom domain", 500, 345, "plane_s")
p.icon("api_t", "apigw", "API Gateway REST<br>tutor (response streaming)", 500, 510, "plane_s")

p.zone("mods", "Module services — AWS Lambda (Node.js 22 / Python 3.13, arm64)", 640, 195, 640, 310, "white",
       "plane_s")
mods = [("l_profile", "profile / auth"), ("l_content", "content / CMS"), ("l_exams", "exams + SymPy grader"),
        ("l_tutor", "tutor / AI gateway"), ("l_analytics", "analytics ingest"),
        ("l_adaptive", "adaptive engine"), ("l_planner", "planner + iCal"), ("l_notif", "notifications"),
        ("l_gamif", "gamification"), ("l_billing", "billing (Stripe)")]
for i, (cid, lbl) in enumerate(mods):
    p.icon(cid, "lambda", lbl, 680 + (i % 5) * 120, 240 + (i // 5) * 130, "mods")

p.icon("ddb", "dynamodb", "DynamoDB<br>1 table per module<br>(on-demand, PITR)", 690, 545, "plane_s")
p.icon("s3_pub", "s3", "S3 content-published<br>+ SPA buckets (OAC)", 860, 545, "plane_s")
p.icon("appcfg", "appconfig", "AppConfig<br>flags + maintenance", 1030, 545, "plane_s")
p.icon("bedrock", "bedrock", "Amazon Bedrock<br>Claude Haiku / Sonnet<br>EU cross-region profile", 1340, 230,
       "plane_s")
p.icon("ses", "ses", "Amazon SES<br>email", 1340, 400, "plane_s")
p.icon("fh", "firehose", "Data Firehose", 1500, 230, "plane_s")
p.icon("lake", "s3", "S3 data lake<br>(Parquet / Iceberg)", 1640, 230, "plane_s")
p.icon("athena", "athena", "Athena + Glue<br>catalog", 1640, 400, "plane_s")
p.icon("guard", "bedrock", "Bedrock Guardrails", 1500, 400, "plane_s")

p.zone("plane_a", "Admin plane (separate pool, WAF IP allow-list, BFF)", 460, 670, 1300, 190, "orange", "reg")
p.icon("cog_a", "cognito", "Cognito user pool<br>admins (Plus, MFA required)", 500, 720, "plane_a")
p.icon("api_a", "apigw", "API Gateway<br>admin HTTP API", 680, 720, "plane_a")
p.icon("bff", "lambda", "admin-bff<br>(group checks)", 860, 720, "plane_a")
p.icon("ports", "lambda", "module admin ports<br>(IAM invoke only)", 1040, 720, "plane_a")
p.icon("audit", "s3", "S3 admin-audit<br>Object Lock (security acct)", 1240, 720, "plane_a")

p.zone("integ", "Async integration and platform services", 460, 890, 1300, 230, "pink", "reg")
p.icon("bus", "eventbridge", "EventBridge<br>domain-bus (+ archive)", 500, 940, "integ")
p.icon("sqs", "sqs", "SQS queue + DLQ<br>per consumer", 660, 940, "integ")
p.icon("sched", "scheduler", "EventBridge Scheduler<br>exam auto-submit, reminders, cron", 820, 940, "integ")
p.icon("sfn", "stepfunctions", "Step Functions<br>analytics ETL", 980, 940, "integ")
p.icon("cw", "cloudwatch", "CloudWatch<br>logs, metrics, alarms", 1140, 940, "integ")
p.icon("xray", "xray", "X-Ray", 1290, 940, "integ")
p.icon("kms", "kms", "KMS CMKs", 1420, 940, "integ")
p.icon("secrets", "secrets", "Secrets Manager", 1540, 940, "integ")
p.icon("backup", "backup", "AWS Backup<br>(daily)", 1660, 940, "integ")

p.edge("u_stu", "r53", "1 DNS")
p.edge("u_stu", "cf_app", "2 HTTPS")
p.edge("cf_app", "waf", "inspect", "sec")
p.edge("cf_app", "api_h", "3 /api/*  + origin secret")
p.edge("cf_app", "api_t", "4 /api/tutor  SSE")
p.edge("u_stu", "cog_s", "OAuth2 + PKCE")
p.edge("cog_s", "x_idp", "federation", style_extra="exitX=0;exitY=0.5;")
p.edge("api_h", "mods", "JWT authorizer")
p.edge("api_t", "l_tutor", "Cognito authorizer")
p.edge("l_tutor", "bedrock", "ConverseStream", "ai")
p.edge("l_tutor", "guard", "ApplyGuardrail", "ai")
p.edge("mods", "ddb", "own table only")
p.edge("cf_app", "s3_pub", "OAC: SPA + lessons")
p.edge("l_analytics", "fh", "PutRecordBatch", "async")
p.edge("fh", "lake", "Parquet", "async")
p.edge("lake", "athena", "")
p.edge("l_notif", "ses", "SendEmail")
p.edge("mods", "bus", "PutEvents", "async")
p.edge("bus", "sqs", "rule per consumer", "async")
p.edge("x_stripe", "cf_app", "webhook (sig)", "async")
p.edge("l_billing", "x_stripe", "Checkout / Portal API")
p.edge("u_adm", "cf_adm", "HTTPS")
p.edge("u_adm", "cog_a", "PKCE + MFA")
p.edge("cf_adm", "api_a", "/api/* (IP allow-list)")
p.edge("api_a", "bff", "admin JWT")
p.edge("bff", "ports", "lambda:Invoke")
p.edge("bff", "audit", "fail-closed write", "sec")
p.edge("ports", "appcfg", "deploy flag", style_extra="")
p.edge("mods", "appcfg", "poll 45 s")
p.legend(1480, 690)
pages.append(p)


# =============================================================================
# 2. Accounts & environments
# =============================================================================
p = Page("2 Accounts & environments", 1820, 1150)
p.title("Accounts, environments and delivery",
        "AWS Organizations with 4 accounts. Identity Center (MFA) for humans, GitHub OIDC for CI. "
        "No long-lived keys. Dev and prod are separate accounts with identical topology.")
p.group("org", "AWS Organization — SCP: EU regions only (+ us-east-1 for CloudFront certs/WAF); non-EU Bedrock "
        "profiles denied · RCP: data perimeter", 30, 80, 1150, 800, "org")

p.group("a_mgmt", "management", 60, 130, 520, 330, "account", "org")
p.icon("org_i", "organizations", "Organizations<br>SCPs / RCPs", 100, 180, "a_mgmt")
p.icon("idc", "identitycenter", "IAM Identity Center<br>(MFA every sign-in)", 240, 180, "a_mgmt")
p.icon("budg", "budgets", "AWS Budgets<br>org 300 · prod 250 · dev 50", 380, 180, "a_mgmt")
p.icon("cex", "costexplorer", "Cost Explorer +<br>Anomaly Detection", 500, 180, "a_mgmt")
p.box("bg", "Break-glass IAM users ×2<br>(hardware keys, alarm on use)", 90, 320, 200, 50, "red", "a_mgmt")
p.box("ps", "Permission sets: Admin, Developer, Prod-Operator (no PII), ReadOnly, Billing, Auditor",
      310, 320, 250, 60, "white", "a_mgmt")

p.group("a_sec", "security (log archive + security tooling)", 610, 130, 540, 330, "account", "org")
p.icon("ct", "cloudtrail", "Org CloudTrail<br>→ S3 log archive", 650, 180, "a_sec")
p.icon("s3_audit", "s3", "S3 admin-audit<br>Object Lock COMPLIANCE", 790, 180, "a_sec")
p.icon("gd", "guardduty", "GuardDuty<br>(delegated admin)", 930, 180, "a_sec")
p.icon("sh", "securityhub", "Security Hub CSPM", 1060, 180, "a_sec")
p.icon("vault", "backup", "Backup copy vault<br>(logically air-gapped)", 650, 330, "a_sec")
p.icon("ath_a", "athena", "Athena qmath-audit", 790, 330, "a_sec")
p.icon("sns_s", "sns", "SNS security alerts<br>→ email / Slack", 930, 330, "a_sec")

for acc, x, label in (("a_dev", 60, "qmath-dev (*.dev.qmath.<tld>, CloudFront Free plans)"),
                      ("a_prod", 610, "qmath-prod (app/admin.qmath.<tld>)")):
    p.group(acc, label, x, 490, 540 if acc == "a_prod" else 520, 370, "account", "org")
    p.icon(acc + "_oidc", "iam", "IAM OIDC provider<br>role qmath-gh-deploy", x + 40, 540, acc)
    p.icon(acc + "_cfn", "cloudformation", "CloudFormation<br>CDKToolkit (qualifier qmath)", x + 190, 540, acc)
    p.icon(acc + "_ssm", "ssm", "SSM Parameter Store<br>/qmath/&lt;env&gt;/* (stack refs)", x + 340, 540, acc)
    p.zone(acc + "_stk", "CDK stacks (eu-north-1 + us-east-1 Edge)", x + 20, 650, 480 if acc == "a_dev" else 500,
           190, "white", acc)
    p.box(acc + "_s1", "Foundation: Edge (us-east-1), Platform, Security, Bus, Observability, Budgets, Backup, Ops",
          x + 35, 685, 220, 60, "blue", acc + "_stk")
    p.box(acc + "_s2", "Per module ×11:<br>&lt;Module&gt;-Data 🔒 (RETAIN, termination-protected)<br>"
          "&lt;Module&gt;-Svc (stateless)", x + 265, 685, 220, 60, "green", acc + "_stk")
    p.box(acc + "_s3", "StudentWeb · AdminWeb (S3 + CloudFront)", x + 35, 765, 220, 50, "purple", acc + "_stk")
    p.box(acc + "_s4", "CodeDeploy: Lambda alias 'live' canary 10 % / 5 min, alarm rollback",
          x + 265, 765, 220, 50, "orange", acc + "_stk")

p.zone("gh", "GitHub (pnpm + Turborepo monorepo)", 1220, 80, 570, 800, "gray")
p.box("gh_repo", "Repo: infra/ (CDK app) · services/&lt;module&gt;/ · apps/student-web · apps/admin-web · "
      "packages/contracts · packages/cdk-constructs", 1240, 120, 530, 60, "white", "gh")
p.box("gh_ci", "ci.yml — PR checks", 1240, 210, 160, 50, "white", "gh")
p.box("gh_dep", "deploy.yml — path-filtered per module", 1420, 210, 170, 50, "white", "gh")
p.box("gh_ops", "ops-run.yml — SSM runbooks", 1610, 210, 160, 50, "white", "gh")
p.box("env_dev", "environment: dev", 1260, 560, 150, 40, "green", "gh")
p.box("env_prod", "environment: prod<br>(required reviewers)", 1440, 560, 150, 50, "orange", "gh")
p.box("env_ops", "environment: prod-ops<br>(2 reviewers)", 1620, 560, 150, 50, "red", "gh")

p.edge("gh_dep", "env_dev", "")
p.edge("gh_dep", "env_prod", "")
p.edge("gh_ops", "env_ops", "")
p.edge("env_dev", "a_dev_oidc", "OIDC AssumeRoleWithWebIdentity", "data")
p.edge("env_prod", "a_prod_oidc", "OIDC (after approval)", "data")
p.edge("a_dev_oidc", "a_dev_cfn", "cdk deploy", "data")
p.edge("a_prod_oidc", "a_prod_cfn", "cdk deploy", "data")
p.edge("idc", "a_dev", "permission sets", "sec")
p.edge("idc", "a_prod", "permission sets (MFA)", "sec")
p.edge("a_prod", "ct", "org trail", "sec")
p.edge("a_prod", "vault", "daily cross-account copy", "data")
p.edge("env_ops", "a_prod_ssm", "SSM Automation (MFA approve)", "sec")
p.edge("budg", "a_prod", "budget action (manual)", "sec")

p.zone("pipe", "Pipeline: build once, promote the same artifact", 30, 910, 1760, 220, "blue")
steps = ["lint + typecheck", "unit tests", "contract check (events/API schemas)", "cdk synth --strict + cdk-nag",
         "cfn-guard + Access Analyzer validate", "gitleaks · OSV · Semgrep", "deploy dev (foundation → modules ∥ web)",
         "DynamoDB migrations (expand/contract)", "integration tests", "manual approval (prod)",
         "deploy prod (canary)", "smoke tests → done"]
prev = None
for i, s in enumerate(steps):
    col, row = i % 6, i // 6
    cid = f"st{i}"
    p.box(cid, f"{i + 1}. {s}", 60 + col * 290, 950 + row * 90, 230, 50,
          "orange" if "approval" in s else ("green" if "deploy" in s else "white"), "pipe")
    if prev:
        p.edge(prev, cid, "")
    prev = cid
p.legend(1480, 640)
pages.append(p)


# =============================================================================
# 3. Network & edge security
# =============================================================================
p = Page("3 Network & edge security", 1820, 1320)
p.title("Network, edge and trust zones",
        "No VPC and no NAT: all compute is Lambda on AWS public endpoints (IAM + TLS 1.2+). Segmentation comes from "
        "accounts, separate student/admin planes, per-module IAM and WAF at every CloudFront distribution.")
p.zone("inet", "Z0 Internet", 30, 90, 200, 1000, "gray")
p.users("n_stu", "Students", 106, 140, "inet")
p.users("n_adm", "Admins", 106, 560, "inet")
p.client("n_cal", "Calendar pollers<br>(Google/Outlook/Apple)", 106, 300, "inet")
p.ext("n_stripe", "Stripe webhooks", 50, 420, 160, 40, "inet")
p.ext("n_bot", "Bots / attackers", 50, 760, 160, 40, "inet")

p.zone("glob", "Z1 Global edge (us-east-1 control plane)", 260, 90, 520, 1000, "purple")
p.icon("n_r53", "route53", "Route 53<br>qmath.&lt;tld&gt; (prod)<br>dev.qmath delegated", 300, 140, "glob")
p.icon("n_acm", "acm", "ACM (us-east-1)<br>CloudFront + Cognito certs", 450, 140, "glob")
p.icon("n_shield", "shield", "Shield Standard", 620, 140, "glob")
p.icon("n_wafs", "waf", "WAF student-acl<br>managed rules · rate rules<br>(auth, tutor, ingest, iCal)", 300,
       330, "glob")
p.icon("n_cfapp", "cloudfront", "CloudFront app.qmath<br>Pro flat-rate plan", 470, 330, "glob")
p.box("n_cff", "CloudFront Functions:<br>SPA routing · strip /api ·<br>add x-qmath-origin", 600, 320, 160, 70,
      "white", "glob")
p.icon("n_wafa", "waf", "WAF admin-acl<br>default BLOCK<br>IP allow-list", 300, 640, "glob")
p.icon("n_cfadm", "cloudfront", "CloudFront admin.qmath<br>pay-as-you-go", 470, 640, "glob")
p.box("n_rhp", "Response headers policy: HSTS, CSP (no unsafe-eval, Trusted Types), X-Frame-Options DENY",
      600, 630, 160, 80, "white", "glob")
p.icon("n_cfapex", "cloudfront", "CloudFront apex<br>→ 301 app (Free)", 470, 900, "glob")

p.group("n_reg", "eu-north-1 — qmath-prod account (no VPC)", 810, 90, 980, 1000, "region")
p.zone("z2", "Z2a Student plane", 830, 130, 600, 470, "green", "n_reg")
p.icon("n_spa", "s3", "S3 student-spa<br>(OAC, private)", 870, 170, "z2")
p.icon("n_cont", "s3", "S3 content-published<br>premium: signed cookies", 1030, 170, "z2")
p.icon("n_origin", "apigw", "origin-api.qmath custom domain<br>9 HTTP API mappings<br>execute-api disabled", 870, 320,
       "z2")
p.icon("n_tutor", "apigw", "Tutor REST API<br>response STREAM, 120 s", 1030, 320, "z2")
p.icon("n_cogs", "cognito", "Cognito students<br>auth.qmath (managed login)", 1190, 320, "z2")
p.icon("n_lmods", "lambda", "Module Lambdas<br>verify x-qmath-origin", 870, 480, "z2")
p.icon("n_lcal", "lambda", "planner-api<br>/ical/{token}.ics", 1030, 480, "z2")
p.icon("n_lbill", "lambda", "billing-stripe-webhook<br>HMAC verify", 1190, 480, "z2")

p.zone("z3", "Z2b Admin plane", 830, 630, 600, 220, "orange", "n_reg")
p.icon("n_aspa", "s3", "S3 admin-spa (OAC)", 870, 680, "z3")
p.icon("n_aapi", "apigw", "origin-admin-api<br>admin HTTP API", 1030, 680, "z3")
p.icon("n_coga", "cognito", "Cognito admins<br>login.admin.qmath", 1190, 680, "z3")

p.zone("z4", "Z3 compute · Z4 data · Z5 management", 1450, 130, 320, 720, "white", "n_reg")
p.icon("n_logs", "s3", "S3 edge-logs<br>(CloudFront std logs v2)", 1490, 170, "z4")
p.icon("n_cwl", "cloudwatch", "CloudWatch Logs<br>WAF logs (us-east-1,<br>IP-redacted, 30 d)", 1640, 170, "z4")
p.icon("n_ddb", "dynamodb", "DynamoDB tables", 1490, 330, "z4")
p.icon("n_bus", "eventbridge", "EventBridge bus", 1640, 330, "z4")
p.icon("n_bed", "bedrock", "Bedrock EU profile", 1490, 480, "z4")
p.icon("n_kms", "kms", "KMS CMKs", 1640, 480, "z4")
p.note("Trust zones (ADR-0003): Z0 Internet · Z1 Edge · Z2a student plane / Z2b admin plane · "
       "Z3 compute (one role per function) · Z4 data · Z5 management/delivery · Z6 third parties.\nA VPC is introduced only if a VPC-bound resource is added "
       "(est. +USD 80/mo for endpoints).", 1470, 650, 290, 160, "z4")

p.edge("n_stu", "n_r53", "DNS")
p.edge("n_stu", "n_cfapp", "HTTPS")
p.edge("n_cal", "n_cfapp", "GET /ical (cached 15 min)")
p.edge("n_stripe", "n_cfapp", "POST webhook (IP set)", "async")
p.edge("n_cfapp", "n_wafs", "inline", "sec")
p.edge("n_cfapp", "n_cff", "")
p.edge("n_cfapp", "n_spa", "/* OAC SigV4")
p.edge("n_cfapp", "n_cont", "/content/* OAC")
p.edge("n_cfapp", "n_origin", "/api/* HTTPS + secret header")
p.edge("n_cfapp", "n_tutor", "/api/tutor/* SSE")
p.edge("n_stu", "n_cogs", "OAuth2 PKCE")
p.edge("n_origin", "n_lmods", "JWT")
p.edge("n_origin", "n_lcal", "path token")
p.edge("n_origin", "n_lbill", "Stripe-Signature")
p.edge("n_adm", "n_cfadm", "HTTPS")
p.edge("n_cfadm", "n_wafa", "inline", "sec")
p.edge("n_cfadm", "n_rhp", "")
p.edge("n_cfadm", "n_aspa", "OAC")
p.edge("n_cfadm", "n_aapi", "/api/*")
p.edge("n_adm", "n_coga", "PKCE + MFA")
p.edge("n_cfapp", "n_logs", "access logs", "data")
p.edge("n_wafs", "n_cwl", "filtered logs", "sec")
p.edge("n_bot", "n_wafs", "blocked / rate-limited", "sec")
p.deny(1260, 900, "execute-api default endpoint disabled")
p.edge("n_bot", "n_cfapex", "", "future")
p.legend(30, 1110)
pages.append(p)


# =============================================================================
# 4. Identity & authorization
# =============================================================================
p = Page("4 Identity & authorization", 1820, 1150)
p.title("Identity and authorization",
        "Two Cognito pools per environment. Student tokens can never reach the admin plane (different issuer, "
        "different distribution, WAF allow-list). Entitlements are re-checked server-side.")
p.zone("idps", "External identity providers", 30, 90, 220, 520, "gray")
p.ext("i_g", "Google (OIDC)", 50, 140, 180, 40, "idps")
p.ext("i_ms", "Microsoft personal (OIDC)", 50, 210, 180, 40, "idps")
p.ext("i_ap", "Sign in with Apple", 50, 280, 180, 40, "idps")
p.ext("i_uni", "Future: University SAML / OIDC<br>(institutional SSO per tenant)", 50, 360, 180, 60, "idps",
      dashed=True)

p.group("i_reg", "eu-north-1 — qmath-prod", 280, 90, 1150, 1020, "region")
p.zone("i_sp", "Student identity plane", 300, 130, 1110, 470, "green", "i_reg")
p.client("i_spa", "Student SPA", 330, 180, "i_sp")
p.icon("i_ml", "cognito", "Managed login v2<br>auth.qmath.&lt;tld&gt;", 480, 180, "i_sp")
p.icon("i_pool", "cognito", "User pool 'students' (Essentials)<br>email verified · optional TOTP / passkey<br>"
       "access token 15 min", 660, 180, "i_sp")
p.icon("i_trig", "lambda", "Triggers: pre-sign-up,<br>post-confirmation,<br>pre-token-generation V2", 860, 180,
       "i_sp")
p.icon("i_prof", "dynamodb", "profile table<br>(tier, tenant, roles)", 1040, 180, "i_sp")
p.box("i_claims", "Custom claims: qm:uid (internal qmathUserId) · qm:tier · qm:tenant · qm:roles<br>"
      "Scopes: qmath.api/&lt;module&gt;.&lt;verb&gt;", 1180, 170, 210, 80, "white", "i_sp")
p.icon("i_jwt", "apigw", "HTTP API JWT authorizers<br>iss=students · aud=SPA · scopes", 480, 400, "i_sp")
p.icon("i_ca", "apigw", "Tutor REST<br>Cognito authorizer", 660, 400, "i_sp")
p.icon("i_mods", "lambda", "Module Lambdas<br>@qmath/authz: tier + tenant<br>from own entitlement copy", 860,
       400, "i_sp")
p.icon("i_bill", "lambda", "billing →<br>subscription.changed", 1040, 400, "i_sp")
p.icon("i_bus", "eventbridge", "domain-bus", 1200, 400, "i_sp")

p.zone("i_ap_", "Admin identity plane", 300, 630, 1110, 300, "orange", "i_reg")
p.client("i_aspa", "Admin SPA", 330, 680, "i_ap_")
p.icon("i_apool", "cognito", "User pool 'admins' (Plus)<br>invite-only · MFA REQUIRED<br>passkey or TOTP",
       480, 680, "i_ap_")
p.box("i_groups", "Groups: admin-super · admin-support · admin-finance · cms-editor · cms-reviewer",
      640, 670, 200, 60, "white", "i_ap_")
p.icon("i_aapi", "apigw", "Admin HTTP API<br>JWT iss=admins", 880, 680, "i_ap_")
p.icon("i_bff", "lambda", "admin-bff<br>route → group policy<br>re-auth for refunds/erasure", 1040, 680, "i_ap_")
p.icon("i_audit", "s3", "admin-audit (Object Lock)<br>security account", 1220, 680, "i_ap_")
p.icon("i_ports", "lambda", "module admin ports<br>(IAM invoke)", 1040, 830, "i_ap_")

p.deny(640, 560, "student token → admin API: no path")

p.zone("i_dev", "Workforce access (management account)", 1450, 90, 340, 1020, "red")
p.icon("i_idc", "identitycenter", "IAM Identity Center<br>MFA every sign-in", 1490, 140, "i_dev")
p.box("i_ps", "Permission sets →<br>dev: Developer, Admin<br>prod: Prod-Operator (no PII read),<br>"
      "ReadOnly, Auditor, Admin (break-glass)", 1480, 260, 280, 90, "white", "i_dev")
p.icon("i_ssm", "ssm", "SSM Automation runbooks<br>(MFA approval, 2-person<br>for destructive)", 1490, 420,
       "i_dev")
p.icon("i_gh", "iam", "GitHub OIDC role<br>qmath-gh-deploy<br>(repo + environment pinned)", 1640, 420, "i_dev")
p.box("i_iam", "Per-module IAM: one role per function (QmathFunction construct), permissions boundary, "
      "own table + own bus source + own queues only. Service roles use aws:SourceAccount / SourceArn.",
      1480, 580, 280, 110, "white", "i_dev")
p.box("i_bg", "Break-glass: 2 IAM users in management with hardware keys; CloudWatch alarm on any use",
      1480, 720, 280, 70, "red", "i_dev")

p.edge("i_spa", "i_ml", "1 auth code + PKCE")
p.edge("i_ml", "i_pool", "")
p.edge("i_pool", "i_g", "federate", style_extra="exitX=0;")
p.edge("i_pool", "i_ms", "", style_extra="exitX=0;")
p.edge("i_pool", "i_ap", "", style_extra="exitX=0;")
p.edge("i_pool", "i_uni", "future", "future", style_extra="exitX=0;")
p.edge("i_pool", "i_trig", "2 triggers")
p.edge("i_trig", "i_prof", "create / read tier")
p.edge("i_spa", "i_jwt", "3 Bearer access token")
p.edge("i_jwt", "i_mods", "")
p.edge("i_spa", "i_ca", "SSE + token")
p.edge("i_bill", "i_bus", "event", "async")
p.edge("i_bus", "i_prof", "tier projection", "async")
p.edge("i_aspa", "i_apool", "PKCE + MFA")
p.edge("i_aspa", "i_aapi", "admin token")
p.edge("i_aapi", "i_bff", "")
p.edge("i_bff", "i_audit", "before/after record", "sec")
p.edge("i_bff", "i_ports", "lambda:Invoke")
p.edge("i_ports", "i_pool", "AdminDisableUser / sign-out", "sec")
p.edge("i_idc", "i_ps", "")
p.edge("i_ps", "i_ssm", "")
p.legend(330, 950)
pages.append(p)


# =============================================================================
# 5. Learning core: content, CMS, exams, adaptive
# =============================================================================
p = Page("5 Learning core (content & exams)", 1820, 1150)
p.title("Learning core — CMS, lessons, exercises, exams and adaptive learning",
        "Course content is authored, reviewed and published by humans (never AI-generated). Published content is "
        "immutable JSON on S3/CloudFront, so lessons render even if the content API is down.")
p.zone("c_cms", "Authoring (admin plane)", 30, 90, 560, 470, "orange")
p.client("c_aspa", "Admin SPA — CMS editor<br>Markdown · LaTeX · widgets · EN/SV", 60, 140, "c_cms")
p.icon("c_bff", "lambda", "admin-bff", 240, 140, "c_cms")
p.icon("c_port", "lambda", "content-admin-port", 400, 140, "c_cms")
p.box("c_wf", "Workflow per item &amp; locale:<br>draft → review → approved → published<br>(reviewer ≠ author, "
      "every save = new version)", 60, 280, 260, 70, "white", "c_cms")
p.icon("c_assets", "s3", "S3 content-assets<br>(presigned PUT)", 400, 290, "c_cms")
p.icon("c_pub", "lambda", "content-publisher<br>build immutable bundles", 240, 430, "c_cms")
p.icon("c_tbl", "dynamodb", "content table<br>ITEM / VERSION / STATE", 400, 430, "c_cms")

p.zone("c_del", "Delivery (student plane)", 620, 90, 560, 470, "green")
p.icon("c_s3", "s3", "S3 content-published<br>/content/{locale}/...<br>/content-premium/* (signed cookies)",
       660, 140, "c_del")
p.icon("c_cf", "cloudfront", "CloudFront app.qmath<br>(path invalidation)", 840, 140, "c_del")
p.client("c_spa", "Student SPA<br>browser-side viz: graphs, 3D, KaTeX", 1020, 140, "c_del")
p.icon("c_api", "lambda", "content-api<br>catalog · progress · access cookies", 840, 300, "c_del")
p.icon("c_ptbl", "dynamodb", "content table<br>PROGRESS#user", 660, 300, "c_del")
p.box("c_evt", "Emits: content.published · content.unpublished · lesson.completed", 660, 450, 300, 40,
      "pink", "c_del")

p.zone("c_ex", "Exams module (practice exercises and simulated exams)", 30, 590, 1150, 520, "blue")
p.client("c_spa2", "Student SPA", 60, 640, "c_ex")
p.icon("c_exapi", "lambda", "exams-api<br>randomize (seeded) · autosave<br>MC / TF / numeric+units", 220, 640,
       "c_ex")
p.icon("c_sympy", "lambda", "exams-grader-symbolic<br>Python 3.13 + SymPy<br>(safe parser, 2 s budget)", 420,
       640, "c_ex")
p.icon("c_extbl", "dynamodb", "exams table<br>ATTEMPT · QUESTION read model", 220, 820, "c_ex")
p.icon("c_sched", "scheduler", "Scheduler at(deadline+15 s)<br>one-time, delete after", 620, 640, "c_ex")
p.icon("c_asq", "sqs", "exams-autosubmit-q", 780, 640, "c_ex")
p.icon("c_asl", "lambda", "exams-autosubmit<br>conditional ACTIVE→SUBMITTED", 940, 640, "c_ex")
p.icon("c_bus", "eventbridge", "domain-bus", 620, 820, "c_ex")
p.icon("c_aiq", "sqs", "tutor-ai-grading-q<br>(tutor module)", 780, 820, "c_ex")
p.icon("c_aig", "lambda", "tutor-ai-grader<br>max concurrency 5", 940, 820, "c_ex")
p.icon("c_exev", "lambda", "exams-events<br>finalize result", 420, 820, "c_ex")
p.icon("c_answers", "s3", "S3 exam-artifacts<br>(free-text / steps)", 60, 820, "c_ex")
p.icon("c_bed", "bedrock", "Bedrock (EU)<br>rubric → JSON", 1080, 820, "c_ex")

p.zone("c_ad", "Adaptive learning", 1210, 90, 580, 1020, "purple")
p.icon("c_adq", "sqs", "adaptive-events-q", 1250, 140, "c_ad")
p.icon("c_ade", "lambda", "adaptive-engine<br>mastery per topic (0–1)<br>difficulty signals", 1420, 140, "c_ad")
p.icon("c_lm", "dynamodb", "adaptive table<br>MASTERY · HABITS · RECS", 1600, 140, "c_ad")
p.icon("c_adapi", "lambda", "adaptive-api<br>dashboard · recommendations<br>· practice sets", 1420, 320, "c_ad")
p.client("c_dash", "Smart dashboard<br>'study next'", 1600, 320, "c_ad")
p.box("c_in", "Consumes: lesson.completed, exercise.attempted, exam.graded, tutor.question.answered, "
      "achievement.unlocked, study.streak.updated, content.published", 1240, 480, 520, 50, "pink", "c_ad")
p.box("c_out", "Emits: profile.mastery.updated · recommendation.updated", 1240, 550, 520, 40, "pink", "c_ad")
p.icon("c_dsql", "dsql", "Future: Aurora DSQL<br>teacher dashboards / tenancy<br>(fed by events)", 1420, 680,
       "c_ad")

p.edge("c_aspa", "c_bff", "CMS routes")
p.edge("c_bff", "c_port", "Invoke")
p.edge("c_port", "c_tbl", "versions")
p.edge("c_aspa", "c_assets", "upload", style_extra="")
p.edge("c_port", "c_pub", "publish")
p.edge("c_pub", "c_s3", "write bundle")
p.edge("c_pub", "c_cf", "invalidate path")
p.edge("c_cf", "c_s3", "OAC")
p.edge("c_spa", "c_cf", "GET lesson JSON")
p.edge("c_spa", "c_api", "progress / access")
p.edge("c_api", "c_ptbl", "")
p.edge("c_spa2", "c_exapi", "start / answer / submit")
p.edge("c_exapi", "c_sympy", "sync invoke")
p.edge("c_exapi", "c_extbl", "")
p.edge("c_exapi", "c_answers", "")
p.edge("c_exapi", "c_sched", "CreateSchedule", "async")
p.edge("c_sched", "c_asq", "at deadline", "async")
p.edge("c_asq", "c_asl", "", "async")
p.edge("c_exapi", "c_bus", "ai.grading.requested", "async")
p.edge("c_bus", "c_aiq", "", "async")
p.edge("c_aiq", "c_aig", "", "async")
p.edge("c_aig", "c_bed", "Converse", "ai")
p.edge("c_aig", "c_bus", "ai.grading.completed", "async")
p.edge("c_bus", "c_exev", "", "async")
p.edge("c_exev", "c_extbl", "exam.graded (outbox)")
p.edge("c_bus", "c_adq", "learning events", "async")
p.edge("c_adq", "c_ade", "", "async")
p.edge("c_ade", "c_lm", "")
p.edge("c_adapi", "c_lm", "")
p.edge("c_dash", "c_adapi", "")
p.edge("c_bus", "c_dsql", "future read model", "future")
p.legend(860, 980 - 20)
pages.append(p)


# =============================================================================
# 6. AI tutor
# =============================================================================
p = Page("6 AI tutor", 1820, 1150)
p.title("AI tutor and AI grading — Amazon Bedrock (EU only)",
        "The tutor module is the only Bedrock caller (AI gateway). Quotas, spend cap, model router, Guardrails "
        "and circuit breaker have a single owner. A tutor or Bedrock outage never blocks lessons or exams.")
p.client("t_spa", "Student SPA<br>fetch() ReadableStream<br>KaTeX render", 40, 260)
p.icon("t_cf", "cloudfront", "CloudFront<br>/api/tutor/*<br>origin timeout 60 s", 200, 260)
p.icon("t_waf", "waf", "WAF rate rule<br>tutor routes", 200, 120)

p.group("t_reg", "eu-north-1 — Tutor-Svc / Tutor-Data stacks", 340, 90, 1050, 1020, "region")
p.icon("t_rest", "apigw", "REST API (stage v1)<br>STREAM proxy · 120 s<br>Cognito authorizer · 20 rps", 380,
       260, "t_reg")
p.icon("t_stream", "lambda", "tutor-stream<br>streamifyResponse · 150 s<br>reserved conc. 30 (cap)", 580, 260,
       "t_reg")
p.zone("t_core", "ai-core library (inside tutor Lambdas)", 380, 400, 520, 250, "teal", "t_reg")
for i, (cid, lbl) in enumerate([("t_ctx", "1 Context assembler<br>(lesson pack ≤ 3k tok)"),
                                ("t_lock", "2 Exam lock<br>(423 in exam)"),
                                ("t_quota", "3 Quota + spend cap<br>reserve → settle"),
                                ("t_cb", "4 Circuit breaker<br>CB#bedrock#model"),
                                ("t_router", "5 Model router<br>heuristic → Nova Micro"),
                                ("t_price", "6 Price table<br>µUSD accounting")]):
    p.box(cid, lbl, 400 + (i % 3) * 165, 440 + (i // 3) * 95, 150, 60, "white", "t_core")
p.icon("t_s3", "s3", "S3 content-published<br>tutor-context/ · grading-pack/", 960, 260, "t_reg")
p.icon("t_usage", "dynamodb", "tutor table: quota items<br>QUOTA#user#day/month<br>SPEND#yyyy-mm (8 shards)", 960, 420,
       "t_reg")
p.icon("t_tbl", "dynamodb", "tutor table: Q&amp;A log<br>(pseudonymous, PII-scrubbed,<br>TTL 180 d)", 960,
       570, "t_reg")
p.icon("t_cfg", "appconfig", "AppConfig<br>tutor.enabled · cap · quotas", 1160, 260, "t_reg")
p.icon("t_gr", "bedrock", "Guardrail tutor-input<br>(student text only)", 1160, 420, "t_reg")
p.box("t_ladder", "Degradation ladder (global cap USD 120/mo; free pool 40, paid 80):<br>70 % alarm · 85 % deep "
      "off for free · 95 % free tutor paused · 100 % hard stop (lessons/exams unaffected)", 1100, 560, 270, 90,
      "red", "t_reg")
p.box("t_quotas", "Quotas — Free: 10 q/day, 100/mo, 10 AI-graded/mo · Paid: 60 q/day, 1,000/mo (15 deep/day), "
      "200 AI-graded/mo", 1100, 670, 270, 70, "white", "t_reg")

p.zone("t_grade", "Async AI grading", 380, 700, 700, 190, "pink", "t_reg")
p.icon("t_bus", "eventbridge", "domain-bus", 410, 750, "t_grade")
p.icon("t_q", "sqs", "tutor-ai-grading-q<br>+ DLQ (redrive daily)", 560, 750, "t_grade")
p.icon("t_grader", "lambda", "tutor-ai-grader<br>max concurrency 5", 720, 750, "t_grade")
p.icon("t_exams", "lambda", "exams module", 900, 750, "t_grade")
p.icon("t_ev", "lambda", "tutor-events<br>(entitlements, exam lock,<br>user.deleted)", 410, 930, "t_reg")
p.icon("t_cw", "cloudwatch", "CloudWatch EMF<br>tokens by model×tier<br>AICostMicroUSD", 600, 930, "t_reg")
p.icon("t_budget", "budgets", "AWS Budgets action<br>(incl. Marketplace)<br>→ deny Bedrock", 780, 930, "t_reg")
p.icon("t_jobs", "scheduler", "Scheduler: spend snapshot<br>hourly, DLQ redrive", 960, 930, "t_reg")

p.zone("t_bed", "Amazon Bedrock — EU cross-region inference profiles (global.* / us.* denied by SCP)", 1420, 90,
       370, 1020, "teal")
for i, (cid, lbl) in enumerate([("b_simple", "tutor-simple<br>Claude Haiku 5.5 (no thinking)"),
                                ("b_deep", "tutor-deep<br>Haiku 5.5 thinking / Sonnet 5.5"),
                                ("b_router", "router<br>Amazon Nova Micro"),
                                ("b_gp", "grade-primary<br>Claude Haiku 5.5"),
                                ("b_ge", "grade-escalate<br>Claude Sonnet 5.5"),
                                ("b_fb", "fallback-lite<br>Amazon Nova 2 Lite")]):
    p.icon(cid, "bedrock", lbl, 1580, 140 + i * 130, "t_bed")
p.box("b_geo", "EU geo routing from eu-north-1:<br>eu-central-1 · eu-north-1 · eu-south-1 · eu-south-2 · "
      "eu-west-1 · eu-west-3", 1440, 930, 330, 60, "white", "t_bed")

p.edge("t_spa", "t_cf", "1 POST …/messages")
p.edge("t_cf", "t_waf", "", "sec")
p.edge("t_cf", "t_rest", "2 SSE (heartbeat 15 s)")
p.edge("t_rest", "t_stream", "3 STREAM")
p.edge("t_stream", "t_core", "")
p.edge("t_ctx", "t_s3", "GetObject")
p.edge("t_quota", "t_usage", "TransactWriteItems")
p.edge("t_stream", "t_cfg", "flags")
p.edge("t_stream", "t_gr", "ApplyGuardrail", "ai")
p.edge("t_router", "b_router", "ambiguous ~25 %", "ai")
p.edge("t_stream", "b_simple", "4 ConverseStream", "ai")
p.edge("t_stream", "b_deep", "deep requests", "ai")
p.edge("t_stream", "t_tbl", "5 log Q&amp;A")
p.edge("t_stream", "t_bus", "tutor.question.answered", "async")
p.edge("t_exams", "t_bus", "ai.grading.requested", "async")
p.edge("t_bus", "t_q", "", "async")
p.edge("t_q", "t_grader", "", "async")
p.edge("t_grader", "b_gp", "Converse JSON", "ai")
p.edge("t_grader", "b_ge", "low confidence", "ai")
p.edge("t_grader", "t_bus", "ai.grading.completed", "async")
p.edge("b_simple", "b_fb", "fallback", "future")
p.edge("t_bus", "t_ev", "", "async")
p.edge("t_ev", "t_usage", "tier / lock projection")
p.edge("t_stream", "t_cw", "metrics", "data")
p.edge("t_budget", "t_stream", "deny policy", "sec")
p.edge("t_jobs", "t_usage", "", "async")
p.legend(40, 940)
pages.append(p)


# =============================================================================
# 7. Event-driven integration
# =============================================================================
p = Page("7 Event-driven integration", 1820, 1300)
p.title("Event-driven integration — EventBridge domain-bus",
        "IDs only (no PII) in a versioned envelope. One rule → one SQS queue (+DLQ) per consuming module. "
        "At-least-once, idempotent consumers on meta.eventId. Critical events use a transactional outbox.")
prods = [("pr_profile", "profile", "user.created · user.updated · user.consent.changed · user.suspended · "
                                   "user.deleted* · user.export.requested · user.export.ready"),
         ("pr_content", "content", "content.published · content.unpublished · lesson.completed"),
         ("pr_exams", "exams", "exercise.attempted · exam.started · exam.submitted · ai.grading.requested · "
                               "exam.graded*"),
         ("pr_tutor", "tutor", "ai.grading.completed · tutor.question.answered · ai.quota.exceeded · "
                               "ai.spend.threshold.crossed · ai.circuit.changed"),
         ("pr_adaptive", "adaptive", "profile.mastery.updated · recommendation.updated"),
         ("pr_planner", "planner", "planner.item.completed · planner.reminder.due · study.streak.updated · "
                                   "study.streak.at-risk"),
         ("pr_gamif", "gamification", "achievement.unlocked · city.level.changed"),
         ("pr_billing", "billing", "subscription.changed* · payment.failed · refund.issued"),
         ("pr_all", "every module", "gdpr.erasure.completed* · gdpr.export.part.ready")]
p.zone("prod", "Producers (source = qmath.<module>)", 30, 90, 560, 1120, "white")
for i, (cid, m, ev) in enumerate(prods):
    p.icon(cid, "lambda", m, 60, 140 + i * 118, "prod", 44)
    p.box(cid + "_t", ev, 140, 132 + i * 118, 430, 60, "pink", "prod")
p.icon("outbox", "dynamodb", "OUTBOX# item +<br>DynamoDB Stream →<br>outbox-relay", 640, 140)
p.note("* = transactional outbox (written in the same TransactWriteItems as the state change; never lost)",
       620, 260, 200, 90)

p.group("ev_reg", "eu-north-1", 860, 90, 940, 1160, "region")
p.icon("bus7", "eventbridge", "domain-bus (classic custom bus, CMK)", 900, 600, "ev_reg", 64)
p.icon("arch", "eventbridge", "archive domain-archive<br>30 days · replay", 900, 820, "ev_reg")
p.box("reg7", "Schema registry qmath.domain<br>(JSON Schema from packages/contracts, CI-validated)", 870, 420,
      200, 60, "white", "ev_reg")
p.icon("tdlq", "sqs", "domain-bus-target-dlq<br>(rule delivery failures)", 900, 980, "ev_reg")
cons = [("profile", "subscription.changed, gdpr.*"), ("content", "user.deleted"),
        ("exams", "ai.grading.completed, content.*, subscription.changed, user.deleted"),
        ("tutor", "ai.grading.requested, exam.started/submitted, subscription.changed, user.deleted"),
        ("analytics", "learning events, user.consent.changed, user.deleted (+ Firehose rule)"),
        ("adaptive", "lesson.completed, exercise.attempted, exam.graded, tutor.question.answered, …"),
        ("planner", "lesson.completed, exam.graded, user.updated, user.deleted"),
        ("notifications", "user.created, planner.reminder.due, exam.graded, achievement.unlocked, payment.*, …"),
        ("gamification", "lesson.completed, exercise.attempted, exam.graded, planner.item.completed, "
                         "study.streak.updated"),
        ("billing", "user.deleted, user.suspended"),
        ("admin", "user.erasure.finalized, ai.spend.threshold.crossed, config.deployed")]
for i, (m, ev) in enumerate(cons):
    y = 130 + i * 96
    p.icon(f"cq_{m}", "sqs", f"{m}-events-q", 1160, y, "ev_reg", 40)
    p.icon(f"cl_{m}", "lambda", f"{m}-events", 1300, y, "ev_reg", 40)
    p.box(f"cr_{m}", ev, 1400, y - 4, 380, 50, "white", "ev_reg")
    p.edge("bus7", f"cq_{m}", "", "async")
    p.edge(f"cq_{m}", f"cl_{m}", "", "async")
p.box("sem", "Consumer contract: batch 10 · window 1 s · ReportBatchItemFailures · maxReceiveCount 5 → DLQ "
      "(alarm > 0) · idempotency TTL 7 d · TOMBSTONE#user drops replays after erasure", 870, 1180, 910, 50,
      "blue", "ev_reg")
for cid, _, _ in prods:
    p.edge(cid + "_t", "bus7", "", "async")
p.edge("outbox", "bus7", "PutEvents", "async")
p.edge("bus7", "arch", "", "data")
p.edge("bus7", "tdlq", "after 24 h / 185 retries", "sec")
p.edge("reg7", "bus7", "", "future")
p.legend(620, 380)
pages.append(p)


# =============================================================================
# 8. Analytics pipeline
# =============================================================================
p = Page("8 Analytics pipeline", 1820, 1050)
p.title("Consent-gated analytics pipeline",
        "Fully decoupled from learning paths (fire-and-forget, drop after one retry). Non-essential signals need "
        "opt-in consent. Analytics uses random pseudonymous IDs kept in an isolated mapping table.")
p.client("a_spa", "Student SPA<br>consent banner (opt-in)<br>device/browser signals if supported", 40, 220)
p.icon("a_cf", "cloudfront", "CloudFront + WAF<br>/api/analytics", 240, 220)
p.group("a_reg", "eu-north-1", 380, 90, 1410, 920, "region")
p.icon("a_api", "apigw", "analytics HTTP API<br>/v1/events (JWT)<br>/v1/anonymous-events", 420, 220, "a_reg")
p.icon("a_ing", "lambda", "analytics-ingest<br>schema + size check<br>consent filter · sub→pseudoId", 590,
       220, "a_reg")
p.icon("a_cons", "dynamodb", "profile + analytics tables<br>consent ledger + cache", 590, 420, "a_reg")
p.icon("a_ps", "dynamodb", "pseudonym table 🔒<br>userId → random UUID<br>(own KMS key, no reverse GSI)",
       760, 420, "a_reg")
p.icon("a_fh", "firehose", "Firehose qmath-analytics<br>JSON → Parquet<br>dynamic partition by date", 790, 220,
       "a_reg")
p.icon("a_tr", "lambda", "analytics-transform<br>(domain events:<br>userId → pseudoId)", 790, 120,
       "a_reg")
p.icon("a_bus", "eventbridge", "domain-bus<br>learning events rule", 590, 100 + 20, "a_reg")
p.zone("a_lake", "S3 analytics-lake (SSE-KMS analytics key)", 980, 160, 470, 420, "green", "a_reg")
p.icon("a_raw", "s3", "raw/  dt=YYYY-MM-DD<br>retention 30 days", 1010, 210, "a_lake")
p.icon("a_cur", "s3", "curated/  Iceberg<br>24 months (row-level delete)", 1170, 210, "a_lake")
p.icon("a_agg", "s3", "aggregate/<br>anonymous, kept", 1330, 210, "a_lake")
p.icon("a_glue", "glue", "Glue Data Catalog<br>(no crawlers)", 1090, 400, "a_lake")
p.icon("a_ath", "athena", "Athena workgroups<br>product-analytics · etl · privacy", 1250, 400, "a_lake")
p.icon("a_sfn", "stepfunctions", "analytics-aggregate<br>(nightly 02:15)", 1010, 680, "a_reg")
p.icon("a_sch", "scheduler", "Scheduler cron<br>Europe/Stockholm", 840, 680, "a_reg")
p.client("a_po", "Product owners<br>(Athena / dashboards on<br>consented, pseudonymous data)", 1550, 400,
         "a_reg")
p.icon("a_ev", "lambda", "analytics-events<br>user.deleted → delete pseudoId,<br>purge raw rows", 590, 680, "a_reg")
p.note("Privacy rules: PRV-01..04\n• no non-essential tracking without consent\n• Wi-Fi SSID impossible → "
       "network type + effective speed\n• battery / audio only where the browser exposes them\n• erasure: mapping "
       "deleted ⇒ remaining rows anonymous; Iceberg DELETE for curated", 1170, 640, 330, 140, "a_reg")

p.edge("a_spa", "a_cf", "keepalive fetch")
p.edge("a_cf", "a_api", "")
p.edge("a_api", "a_ing", "")
p.edge("a_ing", "a_cons", "cached consent")
p.edge("a_ing", "a_ps", "cached lookup")
p.edge("a_ing", "a_fh", "PutRecordBatch → 202", "async")
p.edge("a_bus", "a_fh", "rule target", "async")
p.edge("a_fh", "a_tr", "transform", "async")
p.edge("a_fh", "a_raw", "Parquet", "async")
p.edge("a_sch", "a_sfn", "", "async")
p.edge("a_sfn", "a_ath", "StartQueryExecution.sync")
p.edge("a_raw", "a_cur", "CTAS / INSERT", "data")
p.edge("a_cur", "a_agg", "aggregate", "data")
p.edge("a_glue", "a_ath", "")
p.edge("a_po", "a_ath", "query")
p.edge("a_ev", "a_ps", "delete mapping", "sec")
p.edge("a_ev", "a_raw", "purge", "sec")
p.legend(40, 820)
pages.append(p)


# =============================================================================
# 9. Data & backup
# =============================================================================
p = Page("9 Data & backup", 1820, 1150)
p.title("Data stores, encryption, backup and restore",
        "DynamoDB on-demand (USD 0 idle), one table per module, tenant-ready keys (T#{tenant}#…). PITR 35 d + "
        "AWS Backup daily/monthly with a same-region copy to the security account. RTO ≤ 1 working day "
        "(runbook ≈ 2–4 h).")
p.group("d_reg", "eu-north-1 — qmath-prod", 30, 90, 1230, 1020, "region")
p.zone("d_ddb", "DynamoDB — 12 tables (on-demand, PITR 35 d, deletion protection, CMK qmath-pii)", 60, 130, 1170, 320, "white",
       "d_reg")
tables = ["profile", "content", "exams", "tutor", "analytics", "adaptive", "planner", "gamification",
          "billing", "notifications", "admin"]
for i, t in enumerate(tables):
    p.icon(f"dt_{t}", "dynamodb", t, 100 + (i % 6) * 180, 180 + (i // 6) * 130, "d_ddb")
p.icon("dt_pseudo", "dynamodb", "pseudonym 🔒<br>(restricted, own key)", 1000, 310, "d_ddb")
p.zone("d_s3d", "S3 — delivery (OAC, BPA on)", 60, 480, 560, 200, "green", "d_reg")
p.icon("ds_spa", "s3", "student-spa", 100, 530, "d_s3d")
p.icon("ds_aspa", "s3", "admin-spa", 240, 530, "d_s3d")
p.icon("ds_pub", "s3", "content-published<br>(versioned)", 380, 530, "d_s3d")
p.zone("d_s3p", "S3 — private (versioned, SSE-KMS, enforceSSL)", 650, 480, 580, 200, "green", "d_reg")
p.icon("ds_assets", "s3", "content-assets", 690, 530, "d_s3p")
p.icon("ds_exp", "s3", "gdpr-exports<br>(7 d, 5-min links)", 830, 530, "d_s3p")
p.icon("ds_ans", "s3", "exam-artifacts<br>(versioned, backed up)", 970, 530, "d_s3p")
p.icon("ds_lake", "s3", "analytics-lake<br>raw 30 d · curated 24 mo", 1110, 530, "d_s3p")
p.zone("d_keys", "KMS customer-managed keys", 60, 710, 560, 160, "red", "d_reg")
for i, k in enumerate(["qmath-pii", "qmath-pseudo", "qmath-analytics", "qmath-messaging"]):
    p.icon(f"dk{i}", "kms", k, 100 + i * 130, 750, "d_keys", 40)
p.zone("d_prot", "Protection", 650, 710, 580, 380, "blue", "d_reg")
p.icon("d_plan", "backup", "AWS Backup plan<br>qmath-prod-daily", 690, 760, "d_prot")
p.icon("d_vault", "backup", "qmath-prod-vault<br>(daily 7 d · monthly 90 d)", 880, 760, "d_prot")
p.icon("d_ddbpitr", "dynamodb", "PITR (35 d)<br>on every table", 690, 920, "d_prot")
p.box("d_restore", "Restore runbook RB-01 (SSM Automation): restore table/PITR to new name → replay erasure ledger "
      "(from audit Object Lock bucket) → verify → replay events → swap SSM parameter → redeploy Svc stack", 860, 900, 350, 90,
      "white", "d_prot")
p.icon("d_ver", "s3", "S3 versioning +<br>lifecycle (noncurrent 30 d)", 1090, 760, "d_prot")
p.box("d_erase", "GDPR erasure vs backups: erased users in an erasure ledger, re-applied after any restore; "
      "backups age out ≤ 90 d", 60, 900, 560, 60, "red", "d_reg")
p.icon("d_dsql", "dsql", "Future: Aurora DSQL<br>institutions · licences · classes", 100, 1000, "d_reg")

p.group("d_sec", "security account (same region)", 1290, 90, 500, 600, "account")
p.icon("d_cv", "backup", "qmath-backup-lag<br>logically air-gapped vault", 1340, 160, "d_sec")
p.icon("d_audit", "s3", "admin-audit<br>Object Lock COMPLIANCE 2 y", 1500, 160, "d_sec")
p.icon("d_ct", "s3", "org-cloudtrail<br>log archive", 1660, 160, "d_sec")
p.icon("d_kaudit", "kms", "KMS audit key", 1500, 330, "d_sec")
p.box("d_eu", "Optional (PO/DPO decision): cross-region copy to another EU region (eu-central-1). Off by "
      "default — SRS requires student data stored in eu-north-1.", 1310, 480, 460, 70, "gray", "d_sec",
      dashed=True)

p.edge("d_plan", "d_vault", "", "data")
p.edge("d_plan", "d_ddb", "daily", "data")
p.edge("d_plan", "d_s3p", "", "data")
p.edge("d_vault", "d_cv", "cross-account copy", "data")
p.edge("d_cv", "d_eu", "optional", "future")
p.edge("d_restore", "d_vault", "restore", "data")
p.edge("ds_lake", "d_erase", "", "sec")
p.edge("d_ddb", "d_dsql", "future (events)", "future")
p.legend(1300, 760)
pages.append(p)


# =============================================================================
# 10. Observability & cost controls
# =============================================================================
p = Page("10 Observability & cost controls", 1820, 1100)
p.title("Observability, alarms and cost controls",
        "Structured JSON logs with explicit retention, EMF business metrics, selective X-Ray, one composite "
        "'platform degraded' alarm for paging. Budgets + anomaly detection + a real-time AI spend cap.")
p.group("o_reg", "eu-north-1 — per workload account", 30, 90, 1100, 980, "region")
p.icon("o_l", "lambda", "All module Lambdas<br>Powertools Logger / Metrics / Tracer", 70, 160, "o_reg")
p.icon("o_logs", "cloudwatch", "CloudWatch Logs<br>retention prod 14/30/90 d, dev 7 d<br>(CDK fails if unset)", 270,
       160, "o_reg")
p.icon("o_met", "cloudwatch", "Metrics: AWS + Qmath namespace<br>~40 EMF metrics (tokens, quota<br>rejections, "
       "exam submits)", 470, 160, "o_reg")
p.icon("o_xr", "xray", "X-Ray<br>tutor · exams · billing ·<br>notifications only", 270, 340, "o_reg")
p.icon("o_al", "cloudwatch", "~35 alarms:<br>5xx, p95, throttles, DLQ > 0,<br>Firehose, SES reputation",
       670, 160, "o_reg")
p.icon("o_comp", "cloudwatch", "Composite alarm<br>prod-platform-degraded", 870, 160, "o_reg")
p.icon("o_sns", "sns", "SNS alarms-critical (SMS + Slack)<br>/ alarms-warning (email)", 870, 340, "o_reg")
p.users("o_ops", "On-call (2 people)<br>ADR-0027", 1030, 340, "o_reg")
p.icon("o_dash", "cloudwatch", "Dashboards: ops · ai · cost", 470, 340, "o_reg")
p.icon("o_can", "cloudwatch", "Synthetics canary<br>every 30 min<br>app. + admin.", 670, 340, "o_reg")
p.zone("o_adm", "Admin health and cost view (FR-ADM-05)", 60, 520, 1040, 220, "orange", "o_reg")
p.client("o_aspa", "Admin SPA<br>/health · /costs", 90, 570, "o_adm")
p.icon("o_mon", "lambda", "admin-bff monitoring<br>GetMetricData (cached)", 270, 570, "o_adm")
p.icon("o_snap", "lambda", "admin-cost-snapshot<br>daily Cost Explorer read", 470, 570, "o_adm")
p.icon("o_atbl", "dynamodb", "admin table<br>COSTSNAP#date", 670, 570, "o_adm")
p.icon("o_spend", "dynamodb", "tutor table<br>SPEND#yyyy-mm (real time)", 870, 570, "o_adm")
p.icon("o_cfg", "appconfig", "AppConfig: AI cap &amp; quotas", 470, 820, "o_reg")
p.icon("o_tutor", "lambda", "tutor Lambdas", 670, 820, "o_reg")
p.box("o_tags", "Cost allocation tags: qmath:env · qmath:module (activated in management). "
      "Bedrock application inference profiles per tier/feature.", 80, 810, 330, 70, "white", "o_reg")

p.zone("o_glob", "Global / us-east-1", 1160, 90, 630, 250, "purple")
p.icon("o_hc", "route53", "Route 53 health check<br>/api/content/v1/health", 1200, 150, "o_glob")
p.icon("o_bill", "cloudwatch", "EstimatedCharges<br>billing alarm", 1380, 150, "o_glob")
p.icon("o_sns2", "sns", "SNS qmath-billing-alerts", 1560, 150, "o_glob")
p.group("o_mgmt", "management account — FinOps", 1160, 370, 630, 700, "account")
p.icon("o_bud", "budgets", "AWS Budgets<br>org 300 · prod 250 · dev 50<br>Bedrock+Marketplace 120 · per module",
       1200, 430, "o_mgmt")
p.icon("o_act", "budgets", "Budget actions<br>dev: auto SCP deny Bedrock<br>prod: manual-approve IAM deny",
       1400, 430, "o_mgmt")
p.icon("o_cad", "costexplorer", "Cost Anomaly Detection<br>service · account · module tag", 1600, 430, "o_mgmt")
p.icon("o_ce", "costexplorer", "Cost Explorer API<br>(qmath-cost-reader role)", 1200, 640, "o_mgmt")
p.icon("o_cur", "s3", "Phase 2 (~10k students):<br>Data Exports CUR 2.0 → S3 → Athena", 1400, 640, "o_mgmt")
p.box("o_cost", "Estimate (see cost-estimate.md): ~USD 230/mo total at 1k students (within 200–300). "
      "~USD 1,000–1,500/mo at 10k → needs the USD 3,000 ceiling confirmed.", 1190, 830, 570, 70, "red", "o_mgmt")

p.edge("o_l", "o_logs", "JSON logs", "data")
p.edge("o_logs", "o_met", "EMF", "data")
p.edge("o_l", "o_xr", "traces", "data")
p.edge("o_met", "o_al", "")
p.edge("o_al", "o_comp", "")
p.edge("o_comp", "o_sns", "critical")
p.edge("o_sns", "o_ops", "email")
p.edge("o_met", "o_dash", "")
p.edge("o_can", "o_met", "")
p.edge("o_aspa", "o_mon", "")
p.edge("o_mon", "o_met", "GetMetricData")
p.edge("o_snap", "o_ce", "AssumeRole (daily)", "sec")
p.edge("o_snap", "o_atbl", "")
p.edge("o_mon", "o_spend", "")
p.edge("o_aspa", "o_cfg", "PUT ai-cap (via BFF)")
p.edge("o_cfg", "o_tutor", "poll 45 s")
p.edge("o_tutor", "o_spend", "reserve / settle")
p.edge("o_hc", "o_bill", "")
p.edge("o_bill", "o_sns2", "")
p.edge("o_bud", "o_act", "")
p.edge("o_bud", "o_sns2", "80 / 100 %", "async")
p.edge("o_cad", "o_sns2", "", "async")
p.edge("o_act", "o_tutor", "deny Bedrock", "sec")
p.edge("o_ce", "o_cur", "", "future")
p.legend(820, 900)
pages.append(p)


write(pages, OUT)
print(f"wrote {os.path.abspath(OUT)} with {len(pages)} pages")
