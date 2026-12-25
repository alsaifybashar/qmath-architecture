# Drill: RB-01 off-site dump restore

Drill for [RB-01](../runbooks/rb-01-database-restore.md) step 3, which restores the nightly off-site `pg_dump` pair. Done for QA-03 when "measured RTO is recorded and is under one working day, including the Supabase Auth users."

| Item | State |
|---|---|
| Off-site dump drill on dev: dev dump from `qmath-prod-offsite` into a scratch project in `eu-central-1` | **Step 3 done 2026-12-25** (§2). Steps 4 to 7 are open |
| Local rehearsal of the same dump and restore path, with Auth users | **Done 2026-12-20** (below). It found two defects in `ops/db/restore.sh` |
| Measured RTO under one working day, including Auth users | **Open.** On hosted, migrations, load and checks took 56 s (§2). The RTO also needs the smoke test of step 7 |

## 1. Local rehearsal (2026-12-20)

No hosted service and no AWS were touched. All data is synthetic: the dev seed course and `drill-<hex>@qmath.test` users.

| | |
|---|---|
| Source | The shared local Supabase stack `qmath` (Postgres 17.12, GoTrue v2.199). The dump ran while holding the shared stack lock, so no other session could reset it during the dump |
| Synthetic data added | `scripts/dev/seed.sql`, plus 30 users per setup run (60 in all) made through the Auth admin API, each signed in once. The sign-in creates `profile.identity_map` and `profile.users` and emits `user.created` |
| Scratch target | A new local Supabase stack, `qmath_drill`, on ports 5662x, made with `supabase start`. It applies every migration of this branch's base (`efd7cc9`). This stands in for RB-01 steps 3a and 3b |
| Dump flags | Exactly as in `ops/db/backup.sh`, which `db-backup.yml` runs. Main dump: `pg_dump --format=custom --no-owner`, excluding the 19 Supabase-managed schemas. Auth dump: `--data-only --table=auth.users --table=auth.identities --table=auth.mfa_factors`. Both were piped through `gpg --symmetric --cipher-algo AES256` with a throwaway passphrase |
| Restore | `ops/db/restore.sh` in a `postgres:17-alpine` container with `gnupg`. The target was `postgresql://postgres:…@127.0.0.1:56622/postgres?sslmode=disable`. The URL's `sslmode` overrides the script's `PGSSLMODE=require`. `PROD_PROJECT_REF` and `DEV_PROJECT_REF` were set, so the guard was active |
| Not run | The S3 download, cut-over, RB-05 ledger replay, audit re-import, and the app smoke test of step 7 |

Differences from the dev drill:
- `pg_dump` ran inside the stack's own Postgres image, because the host has no PostgreSQL 17 client.
- Migrations came from `supabase start`, not from step 3b's `psql` loop.
- The source schema was whatever the last session that reset the shared stack had applied. The data loaded with no column mismatch.

### 1.1 Timings

| Step | Took |
|---|---|
| Dump of both files, encrypted (2 files, 359 KB + 44 KB) | **2.4 s** |
| Scratch stack started, all migrations applied (3a, 3b) | **20.7 s** |
| `restore.sh`: decrypt, check, truncate, load Auth, then load module data (3c) | **1.5 s**, plus 1.6 s to install the client tools in the container |
| Checks 3d and 6, and a sign-in on the restored stack | About 1 min by hand |
| **Machine critical path, dump to verified data** | **≈ 25 s** |
| Wall clock from scratch-stack start (16:58:00Z) to verified sign-in (17:00:51Z), with the first two failed attempts and their diagnosis | **2 min 51 s** |

This shows the local mechanics only. A hosted drill adds project creation, migrations over the pooler, the S3 download and network time. The size grows with real data.

### 1.2 Row counts per schema

Exact `count(*)` over every base table, source at dump time against the restored target. Run as `postgres` on both sides with `psql -tA`:

```sql
create temp table c (s text, n bigint);
do $$ declare r record; n bigint; begin
  for r in select schemaname, tablename from pg_tables
    where schemaname in ('platform','profile','content','exams','tutor','analytics','adaptive','planner','notifications','gamification','billing','admin')
       or (schemaname = 'auth' and tablename in ('users','identities','mfa_factors')) loop
    execute format('select count(*) from %I.%I', r.schemaname, r.tablename) into n;
    insert into c values (case when r.schemaname = 'auth' then 'auth.' || r.tablename else r.schemaname end, n);
  end loop; end $$;
select s || '|' || sum(n) from c group by s order by s;
select 'identity_map_without_auth_user|' || count(*) from profile.identity_map m left join auth.users u on u.id = m.auth_user_id where u.id is null;
```

**Every row matched**:

| Schema | Rows | Schema | Rows |
|---|---|---|---|
| `auth.users` | 204 | `exams` | 4,539 |
| `auth.identities` | 204 | `planner` | 22 |
| `auth.mfa_factors` | 0 | `platform` | 169 |
| `profile` | 438 | `admin` | 1 |
| `content` | 122 | adaptive, analytics, billing, gamification, notifications, tutor | 0 each |

Of the 204 Auth users, 60 were made for this drill: the setup ran twice, 30 users each time, because the first dump went untimed. The other 144 are synthetic too, left by earlier local test sessions on the shared stack.

Checks on the target:
- **3d:** 12 platform and module schemas.
- **6:** `profile.identity_map` rows without an Auth user: **0**.
- **Auth works after the restore:**
  - A new user's sign-in got a `qm:uid` claim, so the access-token hook works on the restored data.
  - A restored user got a new password through the admin API and signed in. The token carried **the same `qm:uid`** as its restored `identity_map` row.
- **Guard:** the script refused a target URL containing the dev project ref, exiting with code 1 before it connected.
- **Not restored:** `cron.job` (34 jobs) and `pgmq` (36 queues) came from the migrations, not the dump. Vault had 0 secrets. These are RB-01 step 6 work.

### 1.3 Defects found: `ops/db/restore.sh` fails as written

As written, step 3c fails on any database where students have used exams or content. Both failures rolled back the module-data transaction, as the runbook says. The Auth step had already committed.

1. **Foreign-key order.**
   ```
   COPY failed for table "item_versions": ... violates foreign key constraint "item_versions_item_id_fkey"
   ```
   The migrations create the FKs before the data-only load. The TOC keeps dump order, which is alphabetical, so `item_versions` loads before `items`. Other FK pairs whose child sorts before its parent are at the same risk, for example `exams.attempt_items` → `exams.attempts` and `content.exam_templates` → `content.items`.
2. **Row guards.**
   ```
   exams: exercise_attempts rows are created by the module
   ```
   The load runs as `postgres`, which is not a superuser locally or on hosted, so it cannot disable triggers. `exams.guard_student_writes` rejects the copy. The same kind of guard sits on `notifications.inbox`, `notifications.preferences`, `adaptive.recommendations` and `content.progress`.

**Workaround used to finish the drill (local only, not approved for prod):**
- Set `PGOPTIONS="-c qm.actor=system"` for the restore. The guards let `qm.actor = system` through.
- Order the TOC's `TABLE DATA` lines by FK depth in the scratch schema: `platform` first, then parents before children.

Both belong in `ops/db/restore.sh`. That file is outside this drill's paths, so a follow-up task must change it, add a test that restores a dump with exams and content rows, and run the drill again.

**Fidelity risk found by reading the code, not observed in this drill:** the drill had 0 audit rows. `admin.audit_log_chain` runs on every insert. It resets `ts`, `exported_at` and `retain_until` to the load time and recomputes `seq`, `prev_hash` and `row_hash`. A restored audit log would therefore lose its original times and hash chain, and its rows would be exported off-site again. RB-01 step 5 already takes audit rows from the Object Lock bucket. The fix task must decide whether the dump load skips `admin.audit_log` or keeps the original values.

**RB-01 change:** the trigger check at the end of step 3b expects only `outbox_producer` rows. Today the scratch schema has 69 user triggers, of which 11 are `outbox_producer`, so an operator following it would stop at 3b. RB-01 now says this and links here, so the operator knows the gap before an incident. The steps themselves are unchanged until `restore.sh` is fixed.

## 2. Hosted drill (2026-12-25)

RB-01 step 3 on hosted Supabase, run by the maintainer. All data is synthetic (dev).

| | |
|---|---|
| Source | `qmath-dev-20261225T192244Z` and its `-auth` file, from `db-backup` run 51835813239, downloaded from `qmath-prod-offsite` before the start |
| Target | New Free project `qmath-restore-20261225`, reached over the session pooler |
| Migrations | All 74 of `b6aabf7`, with step 3b's `psql` loop |
| Client | `psql` and `pg_restore` 18 with the unchanged `ops/db/restore.sh` |
| Start to end | 19:37:49Z to 19:38:45Z, **56 s**, without project creation and download |

- **Rows:** 524 rows in the two dumps. Every table's restored count matched its count in the dump.
- **Auth:** `postgres` may truncate and load the `auth` tables on hosted Supabase. 1 user restored; `identity_map` rows without an Auth user: 0.
- **Integrity:** 12 schemas; 17 foreign keys checked, no orphan rows.
- **Not run:** steps 4 to 7: ledger replay, audit re-import, Vault secrets and Auth settings, and the app smoke test. So there is no full RTO yet.

## 3. Next drill

Run RB-01 "Drill" as written: the latest dev dump from `pg_dump/dev/` into a new `qmath-restore-<yyyymmdd>` scratch project in `eu-central-1`, steps 3 to 7 with no cut-over. Record:
- the start time and the smoke-pass time, which together give the RTO;
- the row counts per schema, with the query in §1.2;
- the Auth checks in §1.2.

Delete the scratch project afterwards. Escalate if the RTO is over 4 hours. A drill over 8 working hours fails.
