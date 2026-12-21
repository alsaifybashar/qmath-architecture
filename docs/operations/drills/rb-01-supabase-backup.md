# Drill: RB-01 Supabase backup restore

Drill for [RB-01](../runbooks/rb-01-database-restore.md) step 2: restore a Supabase daily backup, or later PITR, into a new project. Done for QA-03 when "measured RTO is recorded and is under one working day, including the Supabase Auth users."

| Item | State |
|---|---|
| Restore a dev daily backup into a new project and measure the RTO | **Open, blocked.** `qmath-dev` is on the Free plan, which has no daily backups ([platform-setup.md](../platform-setup.md)). The drill needs a paid plan with backups: Pro, on dev or on a temporary project |
| Auth users present after the restore | **Open**, same blocker |
| Measured RTO under one working day | **Open**, same blocker |

Nothing was run against hosted Supabase for this drill.

## When unblocked

1. Pick the newest daily backup of the drill project in the dashboard. Write down the backup time, then the start time T0.
2. Backups → restore to a **new** project in `eu-central-1`. Never restore over the source.
3. When the project is ready, record the row counts per schema and the Auth checks with the queries in [rb-01-offsite-dump.md §1.2](rb-01-offsite-dump.md#12-row-counts-per-schema), and compare them with the source. A daily backup is a physical copy, so expect every count to match the backup time:
   - `select count(*) from auth.users;`
   - `profile.identity_map` rows without an Auth user must be **0**.
   - A synthetic test account signs in and its token carries the same `qm:uid` as before.
4. Run RB-01 step 6 (re-create what the backup does not hold) and step 7 (smoke test from a Vercel preview). Record the time the smoke test passes, T1. **RTO = T1 − T0.**
5. Delete the restored project. Escalate if the RTO is over 4 hours. Over 8 working hours fails the drill.
