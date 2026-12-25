# RB-01 Database restore

Break-glass: yes (README §14.3). Owner: platform owner, backup: backup operator (vacant while there is one maintainer, ADR-0048). Catalogue: [runbooks/README.md](README.md). Backup design: [architecture README §12](../../architecture/README.md) and [ADR-0043](../../architecture/adr/ADR-0043-managed-platform-vercel-supabase.md).

## Targets

- **RTO: 2–4 hours** from declaration to cut-over (README §12.1). The hard limit is **one working day (8 working hours)** (C-07, NFR-12). If the restore is not complete at hour 8, escalate to the PO.
- **RPO:** up to 24 hours at launch (daily Supabase backup and the nightly off-site dump at 02:20 UTC). Up to 1 minute once PITR is on (from about 10k students).

## Restore sources

| Source | Kept | Available | How |
|---|---|---|---|
| Supabase daily backup | 7 days | Supabase Pro | Supabase dashboard → Backups → restore to a new project |
| PITR | 7 days | From about 10k students | Supabase dashboard → Backups → point in time → new project |
| Off-site dump | 35 days | Every night (workflow `db-backup`) | `ops/db/restore.sh` |

The Free plan has no daily backups ([platform-setup.md](../platform-setup.md)). Until prod is on Pro, the off-site dump is the only copy.

Each nightly run uploads two encrypted files under the same timestamp to `pg_dump/prod/`:
- `qmath-prod-<stamp>.dump.gpg`: the platform and module schemas.
- `qmath-prod-<stamp>-auth.dump.gpg`: the Supabase Auth tables `auth.users`, `auth.identities` and `auth.mfa_factors`. `profile.identity_map` points at them.

`ops/db/restore.sh` needs both files. A run without the `-auth` file is not a usable restore point.

**Not in the database dump, so restore them separately:**
- Storage files (`content-assets`, `exam-artifacts`). The nightly bucket sync is not built yet.
- Supabase Vault secrets, `pg_cron` jobs and `pgmq` queues. Re-create them (see step 6).
- Supabase Auth settings, OAuth provider configuration and the access-token hook.
- Auth sessions and refresh tokens. Users sign in again after a cut-over.
- Admin audit copy: it is in the Object Lock bucket `qmath-prod-audit` (step 5).

## Trigger

- Rows lost, changed or corrupted in prod, found by a user report, a data check or Sentry.
- A migration damaged data and a forward fix is not possible. Normally schema changes roll forward, never back by restore (README §14.2). This is the exception for data damage.
- Quarterly restore drill (see "Drill" below).

## Diagnosis

1. Write down the affected schema and tables, the first bad time and the last good time. Use Sentry, `admin.audit_log` and `platform.job_runs`.
2. Choose the scope.
   - **Whole database:** follow this runbook.
   - **One module only:** stop and escalate to the owner. A drilled single-module procedure does not exist yet.
3. Check that the off-site copy is fresh. The operator role needs `s3:ListBucket`.
   ```
   aws s3 ls s3://qmath-prod-offsite/pg_dump/prod/ | grep -v -- '-auth.dump.gpg$' | sort | tail -3
   ```
   Good: a file from the last 26 hours, and the matching `-auth.dump.gpg` file next to it. Bad: no file, an old one, or no `-auth` file. Then open the `db-backup` run in GitHub Actions and read why it failed before you restore from an older dump. A failed nightly run also opens a GitHub issue titled "Nightly prod database backup failed (RB-01)".
4. Pick the restore point: the newest source taken before the first bad time. Write the time in the incident log.

## Actions

**Before you start, confirm you have:**
- Owner access to the prod Supabase project.
- An AWS principal with `s3:ListBucket` and `s3:GetObject` on `qmath-prod-offsite`. This is an operator role, not the CI role, which can only write.
- The backup passphrase from the password manager. GitHub secrets cannot be read back.
- `postgresql-client-17`, `gpg`, AWS CLI v2 and a checkout of the repo at the commit that is in prod.

1. **Declare the incident (PB-02) and turn on maintenance** for the affected modules with RB-02.
   - Good: a module route returns `503 MAINTENANCE`, and `GET /api/{module}/v1/health` still answers.
2. **If the restore point is covered by a Supabase backup or PITR:** in the Supabase dashboard, use Backups → restore to a new project at the chosen time. Go to step 4 when the project is ready.
   - Good: the new project opens and `select count(*) from profile.users;` returns a plausible count.
3. **Otherwise, restore the off-site dump:**
   a. Create a scratch project in `eu-central-1`, named `qmath-restore-<yyyymmdd>`. It must not be the prod or dev project. Copy its session pooler URL.
   b. Apply the migrations of the commit that is deployed in prod to the scratch project, in filename order. Run this from the repo checkout at that commit:
   ```
   export SCRATCH_DATABASE_URL='postgresql://...pooler.supabase.com:5432/postgres?sslmode=require'
   for f in supabase/migrations/*.sql; do psql "$SCRATCH_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$f" || break; done
   ```
   - Good: the loop ends with no error message. Then run the check in step 3d; it must print `12`.
   - This does not record the migrations in `supabase_migrations`. That is fine for a scratch project.
   - Check that the `postgres` role may set `session_replication_role`, which step 3c needs:
   ```
   psql "$SCRATCH_DATABASE_URL" -tA -c "set session_replication_role = replica; show session_replication_role"
   ```
   - Good: `replica`. If it fails with `permission denied`, stop and escalate to Supabase support before step 3c.
   c. Run the restore. Replace the placeholders and use the newest dump before the bad time. Use `set -o pipefail` so the exit code comes from the script and not from `tee`:
   ```
   set -o pipefail
   export PROD_PROJECT_REF=<prod project ref> DEV_PROJECT_REF=<dev project ref>
   export SCRATCH_DATABASE_URL='postgresql://...pooler.supabase.com:5432/postgres?sslmode=require'
   read -rs -p 'Backup passphrase: ' BACKUP_PASSPHRASE && export BACKUP_PASSPHRASE   # not saved in shell history
   ops/db/restore.sh s3://qmath-prod-offsite/pg_dump/prod/<file>.dump.gpg 2>&1 | tee restore-<yyyymmdd>.log
   ```
   - The script refuses a target URL that contains `PROD_PROJECT_REF` or `DEV_PROJECT_REF`: it empties the target's tables first.
   - The script stops before it changes anything if the scratch project does not have the 12 platform and module schemas (step 3b not done) or if the passphrase is wrong.
   - The script then empties the tables of the 12 schemas and the three Auth tables in the scratch project. The migrations insert seed rows, and the dump replaces them with the prod copies. Only run it against the scratch project.
   - The script loads in two steps, each in one transaction. First the Auth users, then the module data with `session_replication_role = replica`, so no trigger fires during the load. Before the data, it creates any monthly `analytics.events_raw` partition the dump holds and the scratch project lacks. Table order does not matter, the row guards do not reject the copied rows, and `admin.audit_log` keeps its original times, export marks and hash chain. The script then checks every foreign key of the module schemas and rolls back on any orphan row. If a step fails, that step is rolled back. Read the log, fix the cause and run the whole script again: it empties the tables again first, so a rerun is safe. Do not accept partial results.
   - Good: exit 0, a line `restore: checked <n> foreign keys, no orphan rows` where `<n>` is 17 at the time of writing (this query on the scratch project prints the current number: `select count(*) from pg_constraint where contype = 'f' and conparentid = 0 and connamespace::regnamespace::text in ('platform','profile','content','exams','tutor','analytics','adaptive','planner','notifications','gamification','billing','admin')`), and the last line reads `data loaded. Run RB-05 before any cut-over.`
   - Bad: any other exit code. The scratch data is then unusable: the module tables are empty or partly replaced. Fix the cause and run the script again before any check or cut-over.
   d. Check the schemas by hand:
   ```
   psql "$SCRATCH_DATABASE_URL" -tA -c "select count(*) from pg_namespace where nspname in ('platform','profile','content','exams','tutor','analytics','adaptive','planner','notifications','gamification','billing','admin')"
   ```
   Good: `12`.
4. **Replay the erasure ledger (RB-05) before any cut-over.** Replay every entry newer than the restore point. Record the number of users replayed.
5. **Re-import admin audit rows newer than the restore point** from the Object Lock bucket `qmath-prod-audit`. Good: the rows in `admin.audit_log` cover the gap to the restore point.
6. **Re-create what the dump does not contain:**
   - Vault secrets, including the consumer secret (RB-04).
   - `pg_cron` jobs that the migrations do not create. Check `select * from cron.job;`.
   - `pgmq` queues, if the migrations do not create them.
   - Supabase Auth settings, OAuth providers and the access-token hook.
   - Storage buckets and files, which need a separate restore (see "Not in the database dump").
   - Supabase Auth settings: the OAuth providers (Google, Microsoft, Apple) with the same client IDs, the email settings, and the custom access-token hook that adds `qm:uid`. Set them in the scratch project to match prod, then check that a new sign-in gets a `qm:uid` claim.
   - Auth users came from the `-auth` dump in step 3c. Check them:
   ```
   psql "$SCRATCH_DATABASE_URL" -tA -c "select count(*) from profile.identity_map m left join auth.users u on u.id = m.auth_user_id where u.id is null"
   ```
   Good: `0`. Every identity-map row points at an Auth user. Any other number: stop and escalate to the owner before cut-over. This runbook cannot repair a missing Auth user.
   - Record `select count(*) from auth.users;` in the incident log. The owner compares it with the prod count at the dump time (Supabase dashboard).
7. **Smoke-test** from a Vercel preview deployment that points at the restored project. Sign in with a synthetic test account, then check `GET /api/{module}/v1/health` for every module. Good: every module returns 200 with a `status` field.
8. **Cut over.** Update the Supabase environment variables in the Vercel prod projects and redeploy. Re-point the consumer and job secrets if the project changed. Good: the prod health checks pass on the new project.
9. **Clear maintenance** with RB-02 (`enabled: false`). Write the audit record and the incident timeline. Keep the old project for 7 days, then remove it.

## Rollback

- **Before cut-over:** delete the restored or scratch project. Prod has not changed.
- **After cut-over:** set the Vercel environment variables back to the old project, which is kept for 7 days, and redeploy (RB-03 if the redeploy is a bad deploy).
- Do not restore prod again to undo a restore. Fix forward.

## Drill

Quarterly, into a new scratch project in `eu-central-1`, from the latest **dev** off-site dump (`pg_dump/dev/`). The dev project holds synthetic data only (architecture README, environments table), so the drill never restores a prod dump. Run steps 3 to 7 with no cut-over. Delete the scratch project after the drill.

The first drill must confirm that the `postgres` role can write the `auth` tables and truncate them. If the Auth load fails with `permission denied`, record the error and escalate to Supabase support. Do not change the script to skip the Auth load. Record the start time, the time the smoke test passed, and the RTO. Escalate if the RTO is over 4 hours. A drill that takes more than 8 working hours is a failed drill.

## Escalation

1. Owner (primary on-call, incident manager).
2. Backup operator, if the owner is unavailable for 60 minutes. Break-glass applies. Vacant while there is one maintainer (ADR-0048).
3. Supabase support: a Pro ticket marked "production down", if the dashboard restore fails.
4. PO: if the restore cannot finish within 8 working hours, or if a move to another region is considered (RB-11).
5. DPO (RB-09): if personal data was lost, or if RB-05 cannot erase a user.
