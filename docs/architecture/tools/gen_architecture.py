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
p.icon("r53", "route53", "Route 53<br>qmath.&lt;tld&gt;<br>health check: static /health.json", 291, 165, "edge")
p.icon("cf_app", "cloudfront", "CloudFront app.qmath<br>(flat-rate Pro plan)", 291, 300, "edge")
p.icon("waf", "waf", "AWS WAF web ACLs<br>student · admin", 291, 450, "edge")
p.icon("cf_adm", "cloudfront", "CloudFront admin.qmath<br>(pay-as-you-go, origin mTLS)", 291, 740, "edge")
p.icon("acm", "acm", "ACM certificates", 291, 880, "edge")
p.icon("shield", "shield", "Shield Standard", 291, 1000, "edge")

p.group("reg", "eu-north-1 (Stockholm)", 440, 120, 1340, 1020, "region", "cloud")
p.zone("plane_s", "Student plane", 460, 160, 1300, 480, "green", "reg")
p.icon("cog_s", "cognito", "Cognito user pool<br>students (Essentials)<br>+ regional WAF", 500, 200, "plane_s")
p.icon("api_h", "apigw", "API Gateway<br>9 HTTP APIs (JWT)<br>origin-api custom domain<br>public routes: origin<br>authorizer + route throttles", 500, 345, "plane_s")
p.icon("api_t", "apigw", "API Gateway REST<br>tutor (response streaming)", 500, 510, "plane_s")

p.zone("mods", "Module services — AWS Lambda (nodejs24.x / Python 3.13, arm64)", 640, 195, 640, 310, "white",
       "plane_s")
mods = [("l_profile", "profile / auth<br>+ auth-token-handler"), ("l_content", "content / CMS"), ("l_exams", "exams + SymPy grader"),
        ("l_tutor", "tutor / AI gateway"), ("l_analytics", "analytics ingest"),
        ("l_adaptive", "adaptive engine"), ("l_planner", "planner + iCal"), ("l_notif", "notifications"),
        ("l_gamif", "gamification"), ("l_billing", "billing (Stripe)")]
for i, (cid, lbl) in enumerate(mods):
    p.icon(cid, "lambda", lbl, 680 + (i % 5) * 120, 240 + (i // 5) * 130, "mods")

p.icon("ddb", "dynamodb", "DynamoDB<br>1 table per module<br>(on-demand, PITR)", 690, 545, "plane_s")
p.icon("s3_pub", "s3", "S3 content-published<br>+ SPA buckets (OAC)", 860, 545, "plane_s")
p.icon("appcfg", "appconfig", "AppConfig<br>feature-flags · ai-limits", 1030, 545, "plane_s")
p.icon("ssm_m", "ssm", "SSM parameter<br>maintenance/{module}", 1180, 545, "plane_s")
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
p.edge("cf_app", "api_h", "3 /api/* + origin secret (authorizer)")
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
p.edge("cf_adm", "api_a", "/api/* (IP allow-list, origin mTLS)")
p.edge("api_a", "bff", "admin JWT")
p.edge("bff", "ports", "lambda:Invoke")
p.edge("bff", "audit", "fail-closed write", "sec")
p.edge("ports", "appcfg", "deploy flag", style_extra="")
p.edge("ports", "ssm_m", "RB-02 maintenance on/off", "sec")
p.edge("mods", "appcfg", "poll 45 s")
p.edge("mods", "ssm_m", "30 s cache")
p.legend(1480, 690)
pages.append(p)


# =============================================================================
# 2. Accounts & environments
# =============================================================================
p = Page("2 Accounts & environments", 1820, 1420)
p.title("Accounts, environments and delivery",
        "AWS Organizations with 5 accounts (management, security, dev, prod, recovery). Identity Center (MFA) for humans, "
        "GitHub OIDC for CI. No long-lived keys. Dev and prod are separate accounts with identical topology.")
p.group("org", "AWS Organization — SCP: EU regions only (+ us-east-1 for CloudFront certs/WAF); non-EU Bedrock "
        "profiles denied · RCP: data perimeter (STS federation exemptions: GitHub OIDC + Identity Center SAML only)",
        30, 80, 1150, 1050, "org")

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
p.icon("vault", "backup", "Backup copy vault<br>(logically air-gapped)<br>MPA team", 650, 330, "a_sec")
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
    p.box(acc + "_s4", "CodeDeploy: alias 'live' canary 10 % / 5 min, module-alarm rollback, "
          "AfterAllowTraffic smoke · code signing", x + 265, 765, 220, 60, "orange", acc + "_stk")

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

# fifth account: qmath-recovery (ADR-0039)
p.group("a_rec", "qmath-recovery (Recovery OU) — empty, ~USD 0 idle · same SCP/RCP baseline as prod · own break-glass",
        60, 890, 1090, 220, "account", "org")
p.icon("rec_ram", "ram", "RAM share<br>LAG vault (from security)", 100, 950, "a_rec")
p.icon("rec_vault", "backup", "Restore target for<br>LAG recoveries", 260, 950, "a_rec")
p.box("rec_mpa", "MPA team (multi-party approval): 2 on-call operators + PO — approves vault access when the "
      "owning account is unavailable / compromised", 400, 935, 270, 70, "red", "a_rec")
p.box("rec_rb15", "RB-15 Platform rebuild in a clean account: 1 CDK bootstrap + deploy order · 2 LAG restores of "
      "Tier A stores · 3 re-issue secrets (Stripe, IdP, signing key, origin secret, mTLS cert) · 4 DNS cutover. "
      "Drilled yearly (one LAG restore).", 690, 925, 440, 90, "white", "a_rec")
p.box("rec_bg", "Break-glass (own) · routine restores stay RB-01 in prod", 400, 1030, 270, 40, "gray", "a_rec")
p.edge("vault", "rec_ram", "RAM share (now)", "data")
p.edge("rec_ram", "rec_vault", "restore (MPA-approved)", "data")
p.edge("rec_mpa", "rec_ram", "", "sec")

p.zone("pipe", "Pipeline: build once, promote the same artifact", 30, 1160, 1760, 220, "blue")
steps = ["lint + typecheck", "unit tests", "contract check (events/API schemas)", "cdk synth --strict + cdk-nag",
         "cfn-guard + Access Analyzer validate", "gitleaks · OSV · Semgrep", "deploy dev (foundation → modules ∥ web)",
         "DynamoDB migrations (expand/contract)", "integration tests", "manual approval (prod)",
         "deploy prod (canary)", "smoke tests → done"]
prev = None
for i, s in enumerate(steps):
    col, row = i % 6, i // 6
    cid = f"st{i}"
    p.box(cid, f"{i + 1}. {s}", 60 + col * 290, 1200 + row * 90, 230, 50,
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
        "accounts, separate student/admin planes, per-module IAM and WAF at every CloudFront distribution. Direct origin hits "
        "are stopped by a REQUEST authorizer + route throttles (student) and origin mTLS (admin).")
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
p.icon("n_wafs", "waf", "WAF student-acl<br>managed rules · rate rules<br>(auth, tutor, ingest, iCal)<br>byte-match only (no regex on Pro)",
       300, 330, "glob")
p.icon("n_cfapp", "cloudfront", "CloudFront app.qmath<br>Pro flat-rate plan", 470, 330, "glob")
p.box("n_cff", "CloudFront Functions:<br>SPA routing · strip /api ·<br>add x-qmath-origin", 600, 320, 160, 70,
      "white", "glob")
p.icon("n_wafa", "waf", "WAF admin-acl<br>default BLOCK<br>IP allow-list", 300, 640, "glob")
p.icon("n_cfadm", "cloudfront", "CloudFront admin.qmath<br>pay-as-you-go", 470, 640, "glob")
p.box("n_rhp", "Response headers policy: HSTS, CSP (no unsafe-eval, Trusted Types), X-Frame-Options DENY",
      600, 630, 160, 80, "white", "glob")
p.icon("n_cfapex", "cloudfront", "CloudFront apex<br>→ 301 app (Free)", 470, 900, "glob")
p.icon("n_hc", "route53", "Route 53 health checks<br>GET /health.json (static CF object)<br>+ profile · billing checks", 300, 900,
       "glob")
p.icon("n_mtls", "secrets", "Secrets Manager<br>admin mTLS client cert<br>(private CA, rotate yearly)", 650, 900,
       "glob")

p.group("n_reg", "eu-north-1 — qmath-prod account (no VPC)", 810, 90, 980, 1000, "region")
p.zone("z2", "Z2a Student plane", 830, 130, 600, 470, "green", "n_reg")
p.icon("n_spa", "s3", "S3 student-spa<br>(OAC, private)", 870, 170, "z2")
p.icon("n_cont", "s3", "S3 content-published<br>premium: signed cookies", 1030, 170, "z2")
p.icon("n_origin", "apigw", "origin-api.qmath<br>custom domain, 9 APIs<br>execute-api disabled<br>public routes 5–20 rps", 870, 320,
       "z2")
p.icon("n_tutor", "apigw", "Tutor REST API<br>response STREAM, 120 s", 1030, 320, "z2")
p.icon("n_cogs", "cognito", "Cognito students<br>auth.qmath (managed login)", 1190, 320, "z2")
p.icon("n_auth", "lambda", "origin-authorizer<br>REQUEST, public routes<br>x-qmath-origin · TTL 300 s", 870, 480, "z2")
p.icon("n_lmods", "lambda", "Module Lambdas<br>edge-guard re-check", 1030, 480, "z2")
p.icon("n_lcal", "lambda", "planner-api<br>/ical/{token}.ics", 1190, 480, "z2")
p.icon("n_lbill", "lambda", "billing-stripe-webhook<br>HMAC verify", 1350, 480, "z2")
p.icon("n_tok", "lambda", "auth-token-handler<br>/api/auth/* (same origin)<br>__Host-qm_rt HttpOnly", 1190, 170, "z2")
p.icon("n_cwaf", "waf", "WAF regional (Cognito)<br>100 / 5 min per IP<br>+ IP reputation", 1350, 320, "z2")

p.zone("z3", "Z2b Admin plane", 830, 630, 600, 220, "orange", "n_reg")
p.icon("n_aspa", "s3", "S3 admin-spa (OAC)", 870, 680, "z3")
p.icon("n_aapi", "apigw", "origin-admin-api<br>admin HTTP API<br>mTLS truststore", 1030, 680, "z3")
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
p.edge("n_origin", "n_auth", "public routes")
p.edge("n_origin", "n_lmods", "JWT")
p.edge("n_origin", "n_tok", "/api/auth/*")
p.edge("n_tok", "n_cogs", "PKCE exchange · refresh · revoke")
p.edge("n_cwaf", "n_cogs", "associated", "sec")
p.edge("n_origin", "n_lcal", "path token")
p.edge("n_origin", "n_lbill", "Stripe-Signature")
p.edge("n_adm", "n_cfadm", "HTTPS")
p.edge("n_cfadm", "n_wafa", "inline", "sec")
p.edge("n_cfadm", "n_rhp", "")
p.edge("n_cfadm", "n_aspa", "OAC")
p.edge("n_cfadm", "n_aapi", "/api/* origin mTLS")
p.edge("n_mtls", "n_cfadm", "client cert", "sec")
p.edge("n_hc", "n_cfapp", "probe /health.json", "sec")
p.edge("n_bot", "n_origin", "direct hit: no header → 401; bad header → authorizer, route throttle", "sec")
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
        "different distribution, WAF allow-list). qm:uid comes only from the profile IDMAP (fail-closed); "
        "entitlements are re-checked server-side.")
p.zone("idps", "External identity providers", 30, 90, 220, 520, "gray")
p.ext("i_g", "Google (OIDC)", 50, 140, 180, 40, "idps")
p.ext("i_ms", "Microsoft personal (OIDC)", 50, 210, 180, 40, "idps")
p.ext("i_ap", "Sign in with Apple", 50, 280, 180, 40, "idps")
p.ext("i_uni", "Future: University SAML / OIDC<br>(institutional SSO per tenant)", 50, 360, 180, 60, "idps",
      dashed=True)

p.group("i_reg", "eu-north-1 — qmath-prod", 280, 90, 1150, 1020, "region")
p.zone("i_sp", "Student identity plane", 300, 130, 1110, 470, "green", "i_reg")
p.client("i_spa", "Student SPA<br>access/ID tokens in memory", 330, 180, "i_sp")
p.icon("i_ml", "cognito", "Managed login v2<br>auth.qmath.&lt;tld&gt;", 480, 180, "i_sp")
p.icon("i_pool", "cognito", "User pool 'students' (Essentials)<br>email verified · passkey promoted<br>"
       "access token 15 min · regional WAF", 660, 180, "i_sp")
p.icon("i_trig", "lambda", "Triggers: pre-sign-up (email→qmid),<br>post-confirmation (idempotent),<br>pre-token-generation V2<br>"
       "512 MB · 1 s budget · 1 retry", 860, 180, "i_sp")
p.icon("i_prof", "dynamodb", "profile table<br>IDMAP#sub#{sub} → qmathUserId<br>PROFILE (tier, tenant, roles)", 1040, 180,
       "i_sp")
p.box("i_claims", "Custom claims: qm:uid (from IDMAP only, never sub; no fallback) · qm:tier · qm:tenant · "
      "qm:roles (free/student fallback)<br>Scopes: qmath.api/&lt;module&gt;.&lt;verb&gt;<br>"
      "custom:qmid = mutable, non-authoritative copy (RB-11 export), not in any client's WriteAttributes",
      1220, 150, 180, 170, "white", "i_sp")
p.icon("i_jwt", "apigw", "HTTP API JWT authorizers<br>iss=students · aud=SPA · scopes", 480, 400, "i_sp")
p.icon("i_ca", "apigw", "Tutor REST<br>Cognito authorizer", 660, 400, "i_sp")
p.icon("i_mods", "lambda", "Module Lambdas<br>@qmath/authz: reject if no qm:uid<br>tier + tenant from own copy", 860,
       400, "i_sp")
p.icon("i_tok", "lambda", "auth-token-handler<br>/api/auth/*<br>__Host-qm_rt:<br>HttpOnly · Secure<br>"
       "SameSite=Strict", 330, 400, "i_sp")
p.icon("i_bill", "lambda", "billing →<br>subscription.changed", 1040, 400, "i_sp")
p.icon("i_bus", "eventbridge", "domain-bus", 1220, 400, "i_sp")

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
p.box("i_rcp", "RCP STS statement (ADR-0038): AssumeRoleWithWebIdentity / AssumeRoleWithSAML allowed only when "
      "aws:FederatedProvider = GitHub OIDC provider or Identity Center SAML and aws:ResourceOrgID = Qmath org. "
      "Both paths in policy-simulator CI.", 1480, 820, 280, 110, "white", "i_dev")

p.edge("i_spa", "i_ml", "1 auth code + PKCE")
p.edge("i_ml", "i_pool", "")
p.edge("i_pool", "i_g", "federate", style_extra="exitX=0;")
p.edge("i_pool", "i_ms", "", style_extra="exitX=0;")
p.edge("i_pool", "i_ap", "", style_extra="exitX=0;")
p.edge("i_pool", "i_uni", "future", "future", style_extra="exitX=0;")
p.edge("i_pool", "i_trig", "2 triggers")
p.edge("i_trig", "i_prof", "GetItem IDMAP#sub · missing → idempotent create · error → throw (no token)")
p.edge("i_spa", "i_tok", "code → /api/auth (refresh cookie)")
p.edge("i_tok", "i_pool", "PKCE exchange · refresh · revoke")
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
p.edge("i_rcp", "i_gh", "", "sec")
p.edge("i_rcp", "i_idc", "", "sec")
p.legend(330, 950)
pages.append(p)


# =============================================================================
# 5. Learning core: content, CMS, exams, adaptive
# =============================================================================
p = Page("5 Learning core (content & exams)", 1820, 1150)
p.title("Learning core — CMS, lessons, exercises, exams and adaptive learning",
        "Course content is authored, reviewed and published by humans (never AI-generated). Published content is "
        "immutable JSON on S3/CloudFront (lessons, catalogue, outlines), so they render even if the content API is down. "
        "Publishing and symbolic exam grading run asynchronously through SQS.")
p.zone("c_cms", "Authoring (admin plane)", 30, 90, 560, 470, "orange")
p.client("c_aspa", "Admin SPA — CMS editor<br>Markdown · LaTeX · widgets · EN/SV", 60, 140, "c_cms")
p.icon("c_bff", "lambda", "admin-bff (28 s)<br>long ops → 202 {jobId}", 240, 140, "c_cms")
p.icon("c_port", "lambda", "content-admin-port<br>(≤ 18 s)", 400, 140, "c_cms")
p.box("c_wf", "Workflow per item &amp; locale:<br>draft → review → approved → published<br>(reviewer ≠ author, "
      "every save = new version)", 60, 280, 260, 70, "white", "c_cms")
p.icon("c_assets", "s3", "S3 content-assets<br>(presigned PUT)", 400, 290, "c_cms")
p.icon("c_pub", "lambda", "content-publisher<br>build immutable bundles<br>(reserved 2)", 60, 430, "c_cms")
p.icon("c_pq", "sqs", "content-publish-q<br>ESM max conc. 1 + DLQ", 240, 430, "c_cms")
p.icon("c_tbl", "dynamodb", "content table<br>ITEM / VERSION / STATE<br>PUBLISHJOB#", 400, 430, "c_cms")

p.zone("c_del", "Delivery (student plane)", 620, 90, 560, 470, "green")
p.icon("c_s3", "s3", "S3 content-published<br>/content/v1/{locale}/catalog.json<br>…/courses/{id}/outline.json · lessons<br>"
       "/content/v1/premium/* (signed cookies)", 660, 140, "c_del")
p.icon("c_cf", "cloudfront", "CloudFront app.qmath<br>(path invalidation)", 840, 140, "c_del")
p.client("c_spa", "Student SPA<br>browser-side viz: graphs, 3D, KaTeX", 1020, 140, "c_del")
p.icon("c_api", "lambda", "content-api<br>progress · access cookies<br>catalog route = fallback only", 840, 300, "c_del")
p.note("ADR-0034 (Pro plan): no API edge caching. Catalogue, outlines and plans (/config/plans.{locale}.json) are "
       "static locale bundles (CachingOptimized). API routes use CachingDisabled; JSON &gt; 1 KB gzipped. "
       "Cache behaviours: 8 of 10.", 990, 290, 180, 150, "c_del")
p.icon("c_ptbl", "dynamodb", "content table<br>PROGRESS#user", 660, 300, "c_del")
p.box("c_evt", "Emits: content.published · content.unpublished · lesson.completed", 660, 450, 300, 40,
      "pink", "c_del")

p.zone("c_ex", "Exams module (practice exercises and simulated exams)", 30, 590, 1150, 520, "blue")
p.client("c_spa2", "Student SPA", 60, 640, "c_ex")
p.icon("c_exapi", "lambda", "exams-api<br>submit: ACTIVE→SUBMITTED<br>grade MC / TF / numeric<br>→ gradingStatus PARTIAL", 200, 640,
       "c_ex")
p.icon("c_symq", "sqs", "exams-symbolic-q<br>batch 1–2 · max conc. 20<br>visibility 6× · DLQ", 350, 640, "c_ex")
p.icon("c_sympy", "lambda", "exams-grader-symbolic<br>Python 3.13 + SymPy<br>4 s · reserved 50", 490,
       640, "c_ex")
p.icon("c_extbl", "dynamodb", "exams table<br>ATTEMPT · QUESTION read model", 220, 820, "c_ex")
p.icon("c_sched", "scheduler", "Scheduler at(deadline+15 s)<br>one-time, delete after", 640, 640, "c_ex")
p.icon("c_asq", "sqs", "exams-autosubmit-q", 790, 640, "c_ex")
p.icon("c_asl", "lambda", "exams-autosubmit<br>conditional ACTIVE→SUBMITTED<br>(no sync grader call)", 950, 640, "c_ex")
p.icon("c_bus", "eventbridge", "domain-bus", 620, 820, "c_ex")
p.icon("c_aiq", "sqs", "tutor-ai-grading-q<br>(tutor module)", 780, 820, "c_ex")
p.icon("c_aig", "lambda", "tutor-ai-grader<br>ESM concurrency (AppConfig)<br>provisional until calibrated", 940, 820, "c_ex")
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
p.edge("c_port", "c_tbl", "versions · PUBLISHJOB#")
p.edge("c_aspa", "c_assets", "upload", style_extra="")
p.edge("c_port", "c_pq", "publish → 202 {jobId}", "async")
p.edge("c_pq", "c_pub", "", "async")
p.edge("c_pub", "c_s3", "write bundles (lesson, catalog, outline)")
p.edge("c_pub", "c_cf", "invalidate path")
p.edge("c_cf", "c_s3", "OAC")
p.edge("c_spa", "c_cf", "GET lesson / catalog / outline JSON")
p.edge("c_spa", "c_api", "progress / access")
p.edge("c_api", "c_ptbl", "")
p.edge("c_spa2", "c_exapi", "start / answer / submit")
p.edge("c_exapi", "c_symq", "exam submit: symbolic → PENDING_SYMBOLIC", "async")
p.edge("c_symq", "c_sympy", "", "async")
p.edge("c_exapi", "c_sympy", "single exercise check (sync 4 s &lt; 5 s &lt; 10 s; timeout → GRADING_DEFERRED)",
       style_extra="exitX=0.5;exitY=0;entryX=0.5;entryY=0;")
p.edge("c_asl", "c_symq", "auto-submit: symbolic items", "async",
       style_extra="exitX=0.5;exitY=0;entryX=0.75;entryY=0;jettySize=34;")
p.edge("c_sympy", "c_extbl", "item scores")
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
        "The tutor module is the only Bedrock caller (AI gateway). Pipeline: pre-flight → guardrail → reserve → route → "
        "assemble → invoke. Spend is accounted per pool; a TransactionConflict is retried, then 503 TUTOR_BUSY (never 429). "
        "A tutor or Bedrock outage never blocks lessons or exams.")
p.client("t_spa", "Student SPA<br>fetch() ReadableStream<br>KaTeX render", 40, 260)
p.icon("t_cf", "cloudfront", "CloudFront<br>/api/tutor/*<br>origin timeout 60 s", 200, 260)
p.icon("t_waf", "waf", "WAF rate rule<br>tutor routes", 200, 120)

p.group("t_reg", "eu-north-1 — Tutor-Svc / Tutor-Data stacks", 340, 90, 1050, 1020, "region")
p.icon("t_rest", "apigw", "REST API (stage v1)<br>STREAM proxy · 120 s<br>Cognito authorizer · 20 rps", 380,
       260, "t_reg")
p.icon("t_stream", "lambda", "tutor-stream<br>streamifyResponse · 125 s<br>reserved conc. 30 (cap)", 580, 260,
       "t_reg")
p.zone("t_core", "ai-core library (inside tutor Lambdas) — pipeline order", 380, 400, 520, 250, "teal", "t_reg")
core = [("t_lock", "1 Pre-flight<br>exam lock (423) · quota ·<br>flags (∥ guardrail, pack)"),
        ("t_grd", "2 ApplyGuardrail INPUT<br>recent student turns<br>(PII: Luhn, skip $…$)"),
        ("t_quota", "3 Reserve (µUSD price<br>table): user + pool items,<br>incl. router + guardrail"),
        ("t_router", "4 Model router<br>(anonymised text)<br>heuristic → Nova Micro"),
        ("t_ctx", "5 Assemble context<br>lesson pack ≤ 3k tok<br>(cached per version)"),
        ("t_cb", "6 Invoke via breaker<br>CB#bedrock#model<br>→ settle")]
for i, (cid, lbl) in enumerate(core):
    p.box(cid, lbl, 400 + (i % 3) * 165, 440 + (i // 3) * 95, 150, 60, "white", "t_core")
for a, b in zip([c for c, _ in core], [c for c, _ in core][1:]):
    p.edge(a, b, "")
p.icon("t_s3", "s3", "S3 content-published<br>tutor-context/ · grading-pack/", 960, 260, "t_reg")
p.icon("t_usage", "dynamodb", "tutor table: accounting<br>QUOTA#user#day/month<br>user spend (soft cap)<br>"
       "POOL#free · POOL#paid<br>global = Σ pools", 960, 420, "t_reg")
p.icon("t_tbl", "dynamodb", "tutor table: Q&amp;A log<br>(pseudonymous, PII-scrubbed,<br>promptVersion, TTL 180 d)", 960,
       570, "t_reg")
p.icon("t_cfg", "appconfig", "AppConfig ai-limits<br>(prod-emergency, unmonitored)<br>cap · pools · quotas ·<br>"
       "cachePoint toggles", 1160, 260, "t_reg")
p.icon("t_gr", "bedrock", "Guardrails<br>tutor-input (inline)<br>OUTPUT check on sample", 1160, 420, "t_reg")
p.box("t_ladder", "Degradation ladder — per pool and global (cap recomputed monthly, ≤ USD 120; global = Σ pool "
      "caps): pool 85 % → R3 Haiku high effort · pool 100 % → Haiku-R1 only (never 429) · per-user spend soft cap "
      "(paid USD 1.50, free 0.30) → Haiku-only · global 70 % alarm · 95 % free paused · 100 % hard stop "
      "(lessons/exams unaffected)", 1100, 535, 270, 150, "red", "t_reg")
p.box("t_quotas", "Quotas — Free: 10 q/day, 100/mo, 10 AI-graded/mo · Paid: 60 q/day, 1,000/mo, deep 50/mo at "
      "launch, 200 AI-graded/mo", 1100, 700, 270, 70, "white", "t_reg")
p.box("t_cache", "Prompt caching: one AppConfig toggle per cachePoint per route · lesson-pack point auto-off when "
      "7-d CacheHitRatio &lt; 25 % · system prompt 5-min TTL until 1-h hit rate &gt; 60 %", 1100, 785, 270, 85,
      "white", "t_reg")

p.zone("t_grade", "Async AI grading", 380, 700, 700, 190, "pink", "t_reg")
p.icon("t_bus", "eventbridge", "domain-bus", 410, 750, "t_grade")
p.icon("t_q", "sqs", "tutor-ai-grading-q<br>+ DLQ (redrive daily)", 560, 750, "t_grade")
p.icon("t_grader", "lambda", "tutor-ai-grader<br>max concurrency 5", 720, 750, "t_grade")
p.icon("t_exams", "lambda", "exams module", 900, 750, "t_grade")
p.icon("t_ev", "lambda", "tutor-events<br>(entitlements, exam lock,<br>user.deleted)", 410, 930, "t_reg")
p.icon("t_cw", "cloudwatch", "CloudWatch EMF<br>tokens by model×tier · AICostMicroUSD<br>TransactionConflict · CacheHitRatio", 600, 930, "t_reg")
p.icon("t_budget", "budgets", "AWS Budgets action<br>(incl. Marketplace)<br>→ deny Bedrock", 780, 930, "t_reg")
p.icon("t_jobs", "scheduler", "Scheduler: spend snapshot<br>hourly · DLQ redrive<br>weekly quality sample", 960, 930, "t_reg")
p.icon("t_eval", "lambda", "tutor-quality-sampler (weekly)<br>~1 % of answers: LLM judge +<br>ApplyGuardrail OUTPUT<br>"
       "(CI golden set gates prompts)", 1180, 930, "t_reg")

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
p.edge("t_quota", "t_usage", "TransactWriteItems (user + pool) · conflict → retry ×3 → 503")
p.edge("t_stream", "t_cfg", "limits + toggles")
p.edge("t_grd", "t_gr", "ApplyGuardrail", "ai")
p.edge("t_router", "b_router", "ambiguous ~25 %", "ai")
p.edge("t_stream", "b_simple", "4 ConverseStream", "ai")
p.edge("t_stream", "b_deep", "deep requests", "ai")
p.edge("t_stream", "t_tbl", "5 log Q&amp;A")
p.edge("t_stream", "t_bus", "tutor.question.answered (+promptVersion)", "async")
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
p.edge("t_jobs", "t_eval", "weekly", "async")
p.edge("t_eval", "t_tbl", "read sample")
p.edge("t_eval", "t_gr", "OUTPUT check", "ai")
p.edge("t_eval", "b_ge", "LLM judge (maths correctness)", "ai")
p.legend(40, 940)
pages.append(p)


# =============================================================================
# 7. Event-driven integration
# =============================================================================
p = Page("7 Event-driven integration", 1820, 1420)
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
p.zone("prod", "Producers (source = qmath.<module>)", 30, 90, 420, 1120, "white")
for i, (cid, m, ev) in enumerate(prods):
    p.icon(cid, "lambda", m, 60, 140 + i * 118, "prod", 44)
    p.box(cid + "_t", ev, 125, 132 + i * 118, 305, 60, "pink", "prod")
p.zone("obz", "Outbox relay (QmathEventProducer)", 675, 90, 175, 1120, "blue")
p.icon("ob_tbl", "dynamodb", "module table<br>OUTBOX# item (TTL 7 d)<br>publishedAt · sparse GSI<br>UNPUBLISHED", 740, 130,
       "obz")
p.icon("ob_relay", "lambda", "outbox-relay<br>ESM: retries 5 · max age 1 h<br>bisect on error<br>throw on FailedEntryCount &gt; 0",
       740, 300, "obz")
p.icon("ob_fail", "s3", "S3 {module}-outbox-failures/<br>on-failure destination<br>(payload) · alarm on object", 740,
       470, "obz")
p.icon("ob_sweep", "lambda", "outbox-sweeper (hourly)<br>query GSI UNPUBLISHED<br>republish items &gt; 15 min", 740, 690,
       "obz")
p.icon("ob_alarm", "cloudwatch", "Alarms: IteratorAge &gt; 15 min<br>(paging) · OutboxPublishFailed<br>"
       "· queue ApproximateAgeOfOldestMessage", 740, 860, "obz")
p.note("* = transactional outbox (written in the same TransactWriteItems as the state change). Survives a relay "
       "outage of up to 7 days.", 685, 1040, 155, 120, "obz")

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
      "(alarm > 0) · ApproximateAgeOfOldestMessage alarm per queue · idempotency TTL 7 d · TOMBSTONE#user drops "
      "replays after erasure · replay-name set → no side effects (email, push)", 870, 1180, 910, 50,
      "blue", "ev_reg")
for cid, _, _ in prods:
    p.edge(cid + "_t", "bus7", "", "async")
p.edge("ob_tbl", "ob_relay", "DynamoDB Stream", "async")
p.edge("ob_relay", "bus7", "PutEvents → set publishedAt", "async")
p.edge("ob_relay", "ob_fail", "after retries", "sec")
p.edge("ob_sweep", "bus7", "republish", "async")
p.edge("bus7", "arch", "", "data")
p.edge("bus7", "tdlq", "after 24 h / 185 retries", "sec")
p.edge("reg7", "bus7", "", "future")
p.box("intq", "Module-internal queues (not bus rules): exams-autosubmit-q, exams-symbolic-q, content-publish-q — "
      "each with DLQ + age alarm", 870, 1095, 270, 70, "white", "ev_reg")
p.legend(30, 1230)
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
p = Page("9 Data & backup", 1820, 1320)
p.title("Data stores, encryption, backup and restore",
        "DynamoDB on-demand (USD 0 idle), one table per module, tenant-ready keys (T#{tenant}#…). Backup tiers A / B / "
        "rebuildable; Tier A = PITR 35 d + AWS Backup daily/monthly (advanced features, incremental) + copy to the "
        "logically air-gapped vault, RAM-shared to qmath-recovery. RTO ≤ 1 working day (runbook ≈ 2–4 h); identity RPO 24 h.")
p.group("d_reg", "eu-north-1 — qmath-prod", 30, 90, 1230, 1200, "region")
p.zone("d_ddb", "DynamoDB — 12 tables (on-demand, PITR 35 d, deletion protection, CMK qmath-pii, Backup advanced "
       "features on) · (A) = Tier A, (B) = Tier B", 60, 130, 1170, 320, "white", "d_reg")
tables = [("profile", "A"), ("content", "A"), ("exams", "A"), ("tutor", "A"), ("analytics", "B"), ("adaptive", "A"),
          ("planner", "A"), ("gamification", "A"), ("billing", "A"), ("notifications", "B"), ("admin", "A")]
for i, (t, tier) in enumerate(tables):
    p.icon(f"dt_{t}", "dynamodb", f"{t} ({tier})", 100 + (i % 6) * 180, 180 + (i // 6) * 130, "d_ddb")
p.icon("dt_pseudo", "dynamodb", "pseudonym 🔒<br>(restricted, own key)", 1000, 310, "d_ddb")
p.icon("d_dsql", "dsql", "Future: Aurora DSQL<br>institutions · classes<br>(fed by events)", 1150, 180, "d_ddb")
p.zone("d_s3d", "S3 — delivery (OAC, BPA on) · rebuildable: versioning, no Backup", 60, 480, 560, 200, "green",
       "d_reg")
p.icon("ds_spa", "s3", "student-spa", 100, 530, "d_s3d")
p.icon("ds_aspa", "s3", "admin-spa", 240, 530, "d_s3d")
p.icon("ds_pub", "s3", "content-published<br>(versioned)", 380, 530, "d_s3d")
p.zone("d_s3p", "S3 — private (versioned, SSE-KMS, enforceSSL)", 650, 480, 580, 200, "green", "d_reg")
p.icon("ds_assets", "s3", "content-assets (A)", 680, 530, "d_s3p")
p.icon("ds_exp", "s3", "gdpr-exports<br>(7 d, 5-min links)", 795, 530, "d_s3p")
p.icon("ds_ans", "s3", "exam-artifacts (A)", 910, 530, "d_s3p")
p.icon("ds_bak", "s3", "backups (A)<br>Cognito export", 1025, 530, "d_s3p")
p.icon("ds_lake", "s3", "analytics-lake<br>raw 30 d · curated 24 mo", 1140, 530, "d_s3p")
p.zone("d_keys", "KMS customer-managed keys", 60, 710, 560, 160, "red", "d_reg")
for i, k in enumerate(["qmath-pii", "qmath-pseudo", "qmath-analytics", "qmath-messaging"]):
    p.icon(f"dk{i}", "kms", k, 100 + i * 130, 750, "d_keys", 40)
p.zone("d_prot", "Protection and restore", 650, 710, 580, 560, "blue", "d_reg")
p.icon("d_plan", "backup", "AWS Backup plan<br>qmath-prod-daily<br>(Tier A, incremental)", 690, 760, "d_prot")
p.icon("d_vault", "backup", "qmath-prod-vault<br>(daily 7 d · monthly 90 d)", 880, 760, "d_prot")
p.icon("d_ddbpitr", "dynamodb", "PITR (35 d)<br>Tier A + B tables", 690, 900, "d_prot")
p.icon("d_ver", "s3", "S3 versioning +<br>lifecycle (noncurrent 30 d)", 1090, 760, "d_prot")
p.box("d_restore", "RB-01 restore (SSM Automation), in order:<br>1 restore table / PITR to new name<br>"
      "2 apply QmathModuleData (deletion protection, stream, TTL, PITR, tags)<br>3 repoint /table-name + /stream-arn<br>"
      "4 privacy-ledger-replay from erasure-ledger/ (before cut-over; tombstones before archive replay)<br>"
      "5 verify · 6 replay events (replay-name: no side effects)<br>7 redeploy Svc + Observability stacks<br>"
      "8 cdk import into Data stack (next window)", 830, 880, 380, 170, "white", "d_prot")
p.icon("d_replay", "lambda", "privacy-ledger-replay<br>delete table rows, S3 prefixes,<br>re-created Cognito users;<br>"
       "rewrite TOMBSTONE#", 690, 1060, "d_prot")
p.box("d_rb11", "RB-11 Cognito loss: import CSV built from the profile table (qmathUserId, verified email, IdPs), "
      "Cognito export = cross-check; filtered by the erasure ledger; pre-sign-up matches verified email → qmid. "
      "Identity RPO 24 h (password users reset).", 830, 1070, 380, 90, "white", "d_prot")
p.box("d_tiers", "Backup tiers (ADR-0039) — A: profile, billing, exams, content, adaptive, planner, gamification, admin, "
      "tutor (spend counters), content-assets, exam-artifacts, backups → PITR + daily/monthly Backup + LAG · "
      "B: notifications, analytics consent cache → PITR only · Rebuildable: content-published, SPA buckets → "
      "versioning, no Backup", 60, 895, 560, 85, "white", "d_reg")
p.icon("d_gdpr", "lambda", "profile-gdpr-<br>orchestrator", 100, 1010, "d_reg")
p.box("d_erase", "GDPR erasure vs backups: orchestrator writes erasure-ledger/{qmathUserId}.json BEFORE AdminDeleteUser "
      "(fail-closed); secondary ERASED#{qmathUserId} in profile. Replayed after any restore (tables, S3, RB-11). "
      "Backups age out ≤ 90 d.", 220, 995, 400, 100, "red", "d_reg")

p.group("d_sec", "security account (same region)", 1290, 90, 500, 600, "account")
p.icon("d_cv", "backup", "qmath-backup-lag<br>logically air-gapped vault<br>(MPA team)", 1340, 160, "d_sec")
p.icon("d_audit", "s3", "admin-audit Object Lock<br>COMPLIANCE 2 y<br>+ erasure-ledger/ prefix<br>(~100 d per object)",
       1500, 160, "d_sec")
p.icon("d_ct", "s3", "org-cloudtrail<br>log archive", 1660, 160, "d_sec")
p.icon("d_kaudit", "kms", "KMS audit key", 1500, 330, "d_sec")
p.box("d_eu", "Optional (PO/DPO decision): cross-region copy to another EU region (eu-central-1). Off by "
      "default — SRS requires student data stored in eu-north-1.", 1310, 480, 460, 70, "gray", "d_sec",
      dashed=True)

p.group("d_rec", "qmath-recovery account (Recovery OU)", 1290, 720, 500, 300, "account")
p.icon("d_rram", "ram", "RAM share of<br>LAG vault", 1340, 790, "d_rec")
p.icon("d_rtgt", "dynamodb", "restored Tier A<br>stores (RB-15)", 1500, 790, "d_rec")
p.box("d_rb15", "RB-15 platform rebuild in a clean account: CDK bootstrap/deploy → LAG restores → re-issue "
      "secrets → DNS cutover. MPA-approved; drilled yearly.", 1310, 910, 460, 80, "white", "d_rec")

p.edge("d_plan", "d_vault", "", "data")
p.edge("d_plan", "d_ddb", "daily (Tier A)", "data")
p.edge("d_plan", "d_s3p", "", "data")
p.edge("d_vault", "d_cv", "cross-account copy", "data")
p.edge("d_cv", "d_rram", "RAM share", "data")
p.edge("d_rram", "d_rtgt", "restore", "data")
p.edge("d_cv", "d_eu", "optional", "future")
p.edge("d_restore", "d_vault", "restore", "data")
p.edge("d_restore", "d_replay", "step 4")
p.edge("d_gdpr", "d_audit", "PutObject erasure-ledger/ (before AdminDeleteUser)", "sec")
p.edge("d_replay", "d_audit", "read entries newer than restore point", "sec")
p.edge("d_replay", "d_ddb", "delete user data", "sec")
p.edge("d_rb11", "ds_bak", "cross-check", "data")
p.edge("ds_lake", "d_erase", "", "sec")
p.legend(1300, 1060)
pages.append(p)


# =============================================================================
# 10. Observability & cost controls
# =============================================================================
p = Page("10 Observability & cost controls", 1820, 1320)
p.title("Observability, alarms, operations readiness and cost controls",
        "Module-level alarms (≤ 60 alarm-metrics in prod, ≤ 10 in dev), one paging path per Region, SLOs with burn-rate "
        "alarms, an ORR launch gate. Budgets + anomaly detection + a real-time AI spend cap recomputed monthly.")
p.group("o_reg", "eu-north-1 — per workload account", 30, 90, 1100, 1200, "region")
p.icon("o_l", "lambda", "All module Lambdas<br>Powertools Logger / Metrics / Tracer", 70, 160, "o_reg")
p.icon("o_logs", "cloudwatch", "CloudWatch Logs<br>retention prod 14/30/90 d, dev 7 d<br>(CDK fails if unset)", 270,
       160, "o_reg")
p.icon("o_met", "cloudwatch", "Metrics: AWS + Qmath namespace<br>EMF ModuleErrors{module}, tokens,<br>"
       "TransactionConflict (fixed dims, CI)", 470, 160, "o_reg")
p.icon("o_xr", "xray", "X-Ray<br>tutor · exams · billing ·<br>notifications only", 270, 340, "o_reg")
p.icon("o_al", "cloudwatch", "Module-level alarms (≤ 60 prod):<br>ModuleErrors + p95 per module,<br>account Errors/Throttles,"
       "<br>DLQ, IteratorAge, SLO burn rate", 670, 160, "o_reg")
p.icon("o_comp", "cloudwatch", "Composite (eu-north-1)<br>prod-platform-degraded<br>= canary leg OR 5xx leg", 870, 160,
       "o_reg")
p.icon("o_repage", "lambda", "re-page Lambda<br>ALARM &gt; 15 min →<br>secondary on-call", 1030, 160, "o_reg")
p.icon("o_sns", "sns", "SNS alarms-critical (SMS + Slack)<br>/ alarms-warning (email)", 870, 340, "o_reg")
p.users("o_ops", "On-call (2 people)<br>primary / secondary<br>weekly · SEV1–3", 1030, 340, "o_reg")
p.icon("o_dash", "cloudwatch", "Dashboards: ops · ai · cost<br>(+ sustainability KPIs,<br>cold starts from InitDuration)",
       470, 340, "o_reg")
p.icon("o_can", "cloudwatch", "Synthetics canary<br>every 5 min in exam windows<br>app. + admin.", 670, 340, "o_reg")
p.box("o_slo", "SLOs (README §13), burn-rate alarms: non-tutor API p95 ≤ 800 ms warm / ≤ 2 s incl. cold · exercise "
      "check ≤ 1.5 s · exam submit ≤ 2 s · tutor meta ≤ 1 s, TTFT p95 ≤ 6 s · AI grading P95 &lt; 2 h · availability "
      "99.5 %/month. SLI = canary success × per-module 2xx ratio (admin health view). Business-KPI alarm: zero exam "
      "submissions or lesson completions for 2 h (08–22).", 60, 450, 1040, 60, "blue", "o_reg")
p.zone("o_adm", "Admin health and cost view (FR-ADM-05)", 60, 540, 1040, 210, "orange", "o_reg")
p.client("o_aspa", "Admin SPA<br>/health · /costs", 90, 590, "o_adm")
p.icon("o_mon", "lambda", "admin-bff monitoring<br>GetMetricData (cached)", 270, 590, "o_adm")
p.icon("o_snap", "lambda", "admin-cost-snapshot<br>daily Cost Explorer read ·<br>monthly AI cap recompute", 470, 590,
       "o_adm")
p.icon("o_atbl", "dynamodb", "admin table<br>COSTSNAP#date", 670, 590, "o_adm")
p.icon("o_spend", "dynamodb", "tutor table<br>POOL# spend items (real time)<br>global = Σ pools", 870, 590, "o_adm")
p.zone("o_cfgz", "Runtime configuration (ADR-0030)", 60, 780, 1040, 210, "white", "o_reg")
p.icon("o_ff", "appconfig", "AppConfig feature-flags<br>deploy-specific error monitor<br>(never the paging composite)",
       500, 830, "o_cfgz")
p.icon("o_cfg", "appconfig", "AppConfig ai-limits<br>env prod-emergency (unmonitored)<br>loaded by tutor + grading only",
       110, 830, "o_cfgz")
p.icon("o_ssm", "ssm", "SSM /qmath/{env}/maintenance/{module}<br>standard parameter · 30 s cache<br>(no rollback)", 940,
       830, "o_cfgz")
p.icon("o_tutor", "lambda", "tutor + grading<br>Lambdas", 300, 830, "o_cfgz")
p.icon("o_mods", "lambda", "module Lambdas", 720, 830, "o_cfgz")
p.box("o_tags", "Cost allocation tags: qmath:env · qmath:module (activated in management). "
      "Bedrock application inference profiles per tier/feature.", 60, 1020, 330, 70, "white", "o_reg")
p.box("o_rb", "Break-glass runbooks: RB-01 restore · RB-02 maintenance mode · RB-06 alias rollback · RB-08 AI cap "
      "override. Catalogue RB-01..15 + PB-01..06 (README §14.6); every critical alarm links an RB-/PB- (CDK Aspect).",
      410, 1020, 330, 90, "red", "o_reg")
p.box("o_orr", "ORR launch gate (docs/runbooks/orr.md, ≤ 30 items, PO sponsor): roster named, both paging paths fired "
      "end to end, SMS sandbox exited · RB-01/02/06/08 + canary rollback rehearsed · Lambda/Bedrock quotas granted · "
      "k6 10× exam-deadline spike · DPIA signed + pen test. Re-run yearly and after every SEV1.", 760, 1020, 340, 110,
      "orange", "o_reg")

p.zone("o_glob", "Global / us-east-1", 1160, 90, 630, 270, "purple")
p.icon("o_hc", "route53", "Route 53 health checks<br>/health.json (static CF object)<br>+ profile · billing", 1200, 130,
       "o_glob")
p.icon("o_hcal", "cloudwatch", "health-check alarms<br>(us-east-1)", 1380, 130, "o_glob")
p.icon("o_snsu", "sns", "SNS alarms-critical-use1<br>(same SMS + Slack subscribers)", 1560, 130, "o_glob")
p.icon("o_bill", "cloudwatch", "EstimatedCharges<br>billing alarm", 1380, 260, "o_glob")
p.icon("o_sns2", "sns", "SNS qmath-billing-alerts", 1560, 260, "o_glob")
p.group("o_mgmt", "management account — FinOps", 1160, 390, 630, 540, "account")
p.icon("o_bud", "budgets", "AWS Budgets<br>org 300 · prod 250 · dev 50<br>Bedrock = 1.1 × AI cap · per module",
       1200, 440, "o_mgmt")
p.icon("o_act", "budgets", "Budget actions<br>dev: auto SCP deny Bedrock<br>prod: manual-approve IAM deny",
       1400, 440, "o_mgmt")
p.icon("o_cad", "costexplorer", "Cost Anomaly Detection<br>service · account · module tag", 1600, 440, "o_mgmt")
p.icon("o_ce", "costexplorer", "Cost Explorer API<br>(qmath-cost-reader role)", 1200, 620, "o_mgmt")
p.icon("o_cur", "s3", "Phase 2 (~10k students):<br>Data Exports CUR 2.0 → S3 → Athena", 1400, 620, "o_mgmt")
p.box("o_capf", "Dynamic AI cap (monthly, admin-cost-snapshot → ai-limits):<br>cap = min(40 + 0.55 × paid, 300 − 15 − "
      "1.1 × trailing-30-day non-AI actual), ≤ USD 120", 1190, 750, 570, 50, "white", "o_mgmt")
p.box("o_cost", "Estimate (cost-estimate.md v2, prices verified 2026-12-02): ~USD 282/mo at 1k students with AI at the "
      "dynamic cap (non-AI ~176, AI cap ~91), within 200–300. 10k students → see cost-estimate.md.", 1190, 820, 570,
      70, "red", "o_mgmt")
p.group("o_seca", "security account", 1160, 960, 630, 170, "account")
p.icon("o_sh", "securityhub", "Security Hub CSPM<br>+ GuardDuty", 1200, 1010, "o_seca")
p.icon("o_secr", "eventbridge", "EventBridge rule: GuardDuty ≥ 7, attack sequences,<br>Security Hub CRITICAL, "
       "root / break-glass sign-in,<br>StopLogging → alarms-critical", 1420, 1010, "o_seca")

p.edge("o_l", "o_logs", "JSON logs", "data")
p.edge("o_logs", "o_met", "EMF", "data")
p.edge("o_l", "o_xr", "traces", "data")
p.edge("o_met", "o_al", "")
p.edge("o_al", "o_comp", "")
p.edge("o_comp", "o_sns", "critical")
p.edge("o_sns", "o_ops", "SMS + Slack")
p.edge("o_comp", "o_repage", "still ALARM", "async")
p.edge("o_repage", "o_ops", "re-page secondary")
p.edge("o_met", "o_dash", "")
p.edge("o_can", "o_met", "")
p.edge("o_aspa", "o_mon", "")
p.edge("o_mon", "o_met", "GetMetricData")
p.edge("o_snap", "o_ce", "AssumeRole (daily)", "sec")
p.edge("o_snap", "o_atbl", "")
p.edge("o_snap", "o_cfg", "publish cap (monthly)", "async")
p.edge("o_mon", "o_spend", "")
p.edge("o_aspa", "o_cfg", "RB-08 override (via BFF)")
p.edge("o_cfg", "o_tutor", "limits")
p.edge("o_ff", "o_mods", "flags")
p.edge("o_ssm", "o_mods", "maintenance (RB-02)")
p.edge("o_tutor", "o_spend", "reserve / settle")
p.edge("o_hc", "o_hcal", "")
p.edge("o_hcal", "o_snsu", "critical")
p.edge("o_snsu", "o_ops", "same subscribers")
p.edge("o_bill", "o_sns2", "")
p.edge("o_bud", "o_act", "")
p.edge("o_bud", "o_sns2", "80 / 100 %", "async")
p.edge("o_cad", "o_sns2", "", "async")
p.edge("o_act", "o_tutor", "deny Bedrock", "sec")
p.edge("o_ce", "o_cur", "", "future")
p.edge("o_sh", "o_secr", "findings", "sec")
p.edge("o_secr", "o_sns", "page", "sec")
p.legend(1160, 1145)
pages.append(p)


write(pages, OUT)
print(f"wrote {os.path.abspath(OUT)} with {len(pages)} pages")
