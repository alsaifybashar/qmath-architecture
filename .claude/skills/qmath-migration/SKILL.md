---
name: qmath-migration
description: Write a Qmath Supabase SQL migration with RLS and its pgTAP test, following README §4.3 and CLAUDE.md §2.4. Use whenever you create or change a table, policy, role, function, queue or pg_cron job under supabase/.
---

# Qmath migration

## File
- `supabase/migrations/<UTC yyyymmddHHMMSS>_<module>_<change>.sql`. `<module>` is one of the 11 module names or `platform`. `<change>` is snake_case.
- Never edit a migration that is on `main` (a hook blocks it). Add a new one.
- The tests go in `supabase/tests/<module>/<change>.test.sql`.

## Rules
- Touch only the module's own schema. Never grant on another module's schema.
- Tables have a `text` ULID primary key (generated in code), `created_at timestamptz not null default now()` and `updated_at`. User-scoped rows also carry `user_id text not null` (the qmathUserId) and `tenant_id text not null default 'b2c'`.
- Enable RLS in the same migration that creates the table: `alter table <s>.<t> enable row level security;`.
  - Student-owned rows: `using (user_id = (auth.jwt() ->> 'qm:uid'))`, with a matching `with check` on write policies.
  - Grant the module's own role (created by PLT-02; see `supabase/migrations/*_platform_schemas.sql`) only the DML it needs. No `using (true)` on personal data. Never rely on `service_role`.
- Expand → backfill → contract. The previous app version must keep working after each step: add nullable columns or defaults first, backfill in a separate migration, and drop or tighten later.
- `DROP`, `TRUNCATE` or a column type change makes the migration destructive. Say so in your reply: the PR needs the `destructive-migration` label and the maintainer's explicit approval (ADR-0048), or the conditions of ADR-0056 when the development loop builds it.
- Queues: `pgmq.create('<module>_events')` and `'<module>_events_dlq'`. Jobs: `cron.schedule('<module>-<job>', ...)` with a unique, idempotent job name.
- Columns that hold personal data need a retention rule (README §11.5): an `expires_at` column, or a purge in the module's retention job.
- No real personal data in seeds or tests.

## pgTAP test (required)
Prove at least the following:
1. The tables and columns exist (`has_table`, `has_column`).
2. RLS is on (`policies_are`, or check `relrowsecurity` in `pg_class`).
3. The module role can do what it needs.
4. Another module's role is denied (`throws_ok` with `42501`).
5. Another student is denied. Set the JWT claims with `set local request.jwt.claims = '{"qm:uid":"01J...A"}'` and `set local role authenticated`, then expect no rows or a denial.

## Run
`pnpm run db:reset && pnpm run db:lint && pnpm run db:test`. Not in the development loop: other sessions share the local database, so CI runs these on the PR.
