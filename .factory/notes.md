# PLT-08 notes for the orchestrator

## Secrets and variables the workflow reads
- `db-backup.yml` needs the repo variable `AWS_OFFSITE_BACKUP_ROLE_ARN`.
- Job `backup-prod` (environment `prod`) needs the secrets `PROD_DATABASE_URL` and `PROD_BACKUP_PASSPHRASE`.
- Job `backup-dev` has no environment, so `DEV_DATABASE_URL` and `DEV_BACKUP_PASSPHRASE` must be repository secrets.
- `docs/operations/platform-setup.md` and `docs/operations/bedrock-account-setup.md` do not name these yet. They call the off-site role policy a PLT-08 follow-up. Update them in a task that owns those paths.

## Gaps left open
- Supabase Auth users (`auth` schema) are excluded from the dump. `profile.identity_map` depends on them. RB-01 says not to cut over until the owner has a written method. A follow-up task needs to define and drill that method.
- Storage bucket files (`content-assets`, `exam-artifacts`) have no nightly sync yet. RB-01 says so.
- `backup-dev` has no environment gate. The OIDC trust policy accepts it because it runs on `main`. Review whether that is wanted.
- The repo has no documented command for applying migrations to a remote project. RB-01 step 3b uses a per-file `psql` loop, which I tested only against a local Postgres 17 container.

## What was tested
- Local Supabase Postgres 17 containers: backup from a migrated source, then data-only restore into a freshly migrated scratch container. Also a wrong passphrase, which leaves the scratch data intact.
- Not tested: the real S3 path, the OIDC role, GitHub Actions runs and a Supabase scratch project. These need the real environment.
