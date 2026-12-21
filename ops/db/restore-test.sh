#!/usr/bin/env bash
# Restore test for RB-01 (CI database job, or locally on the `qmath` stack). It resets the local database, so never
# point it anywhere else. Steps:
# 1. seed synthetic rows that need the restore's special handling: guarded exams, content, notifications and planner
#    rows, foreign-key children, chained and exported audit rows, and an analytics partition of an older month;
# 2. dump with ops/db/backup.sh (its pg_dump flags), into a local directory instead of S3;
# 3. re-apply every migration (`supabase db reset`), restore with ops/db/restore.sh and compare row counts and the
#    audit chain;
# 4. restore a second dump that holds an orphan row and check that the load fails and leaves the module tables empty.
# Needs Docker (postgres:17-alpine for the PostgreSQL 17 client tools) and the Supabase CLI.
set -euo pipefail
cd "$(dirname "$0")/../.."

readonly DB_URL='postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable'
readonly PASS='restore-test-passphrase'
readonly SCHEMAS="'platform','profile','content','exams','tutor','analytics','adaptive','planner','notifications','gamification','billing','admin'"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/good" "$work/orphan"

# Runs $1 in a PostgreSQL 17 client container with the repo at /repo and the work directory at /w.
pg17() {
  docker run --rm -i --network host -v "$PWD:/repo:ro" -v "$work:/w" -w /w \
    -e SOURCE_DATABASE_URL="$DB_URL" -e SCRATCH_DATABASE_URL="$DB_URL" -e BACKUP_PASSPHRASE="$PASS" \
    -e PROD_PROJECT_REF=prod-ref-unset -e DEV_PROJECT_REF=dev-ref-unset \
    postgres:17-alpine sh -c "apk add -q bash gnupg >/dev/null && $1"
}
sql() { pg17 "psql '$DB_URL' -v ON_ERROR_STOP=1 -qtA" <<<"$1"; }

counts="select string_agg(k || '=' || n, ' ' order by k) from (
  select n.nspname || case when n.nspname = 'auth' then '.' || c.relname else '' end as k,
    sum((xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint) as n
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind = 'r' and (n.nspname in (${SCHEMAS}) or (n.nspname = 'auth' and c.relname in ('users', 'identities', 'mfa_factors')))
  group by 1) t"
audit="select coalesce(string_agg(concat_ws('|', seq, ts, exported_at, retain_until, prev_hash, row_hash), ' ' order by seq), '') from admin.audit_log"

pnpm run db:reset >/dev/null
admin_uid='01JTESTRESTRE000000000A001'
pg17 "psql '$DB_URL' -v ON_ERROR_STOP=1 -q -v admin_uid=$admin_uid -f /repo/scripts/dev/seed.sql" >/dev/null
sql "
begin;
select set_config('qm.actor', 'system', true);
insert into auth.users (id, email, aud, role)
select gen_random_uuid(), 'restore-test-' || g || '@qmath.test', 'authenticated', 'authenticated' from generate_series(1, 5) g;
insert into content.progress (user_id, lesson_id, course_id, status)
select admin.new_ulid(), '01JDEVSEED1ESS0N1000000000', '01JDEVSEEDC0VRSE0000000000', 'started' from generate_series(1, 5);
insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer)
select admin.new_ulid(), admin.new_ulid(), admin.new_ulid(), 1, '{\"value\": \"2\"}' from generate_series(1, 5);
insert into notifications.preferences (user_id) select admin.new_ulid() from generate_series(1, 5);
with i as (
  insert into planner.items (item_id, user_id, type, title, due_at)
  select admin.new_ulid(), admin.new_ulid(), 'task', 'Restore test ' || g, now() + interval '2 days' from generate_series(1, 5) g
  returning item_id, user_id, due_at)
insert into planner.reminders (reminder_id, item_id, user_id, offset_min, channels, due_at)
select admin.new_ulid(), item_id, user_id, 60, array['inapp'], due_at - interval '1 hour' from i;
insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action, prev_hash, row_hash)
select admin.new_ulid(), 'intent', 'restore-test-' || g, '${admin_uid}', '{admin-super}', 'aal2', 'flags.update', '', ''
from generate_series(1, 3) g;
select admin.mark_audit_exported((select min(seq) from admin.audit_log));
create table analytics.events_raw_202501 partition of analytics.events_raw
  for values from ('2025-01-01 00:00:00+00') to ('2025-02-01 00:00:00+00');
insert into analytics.events_raw (event_id, pseudo_id, category, name, occurred_at, created_at)
values (admin.new_ulid(), gen_random_uuid(), 'essential', 'page.view', '2025-01-15T10:00:00Z', '2025-01-15T10:00:00Z');
commit;
" >/dev/null
source_counts="$(sql "$counts")"
source_audit="$(sql "$audit")"
pg17 "BACKUP_LOCAL_DIR=/w/good bash /repo/ops/db/backup.sh dev" >/dev/null

sql "set session_replication_role = replica;
insert into planner.reminders (reminder_id, item_id, user_id, offset_min, channels, due_at)
values (admin.new_ulid(), '01JTESTRESTRE000000000X001', '01JTESTRESTRE000000000S001', 60, '{inapp}', now());" >/dev/null
pg17 "BACKUP_LOCAL_DIR=/w/orphan bash /repo/ops/db/backup.sh dev" >/dev/null

# A database migrated from scratch: no seed rows of this test, and no partition for January 2025.
pnpm run db:reset >/dev/null
[[ "$(sql "select to_regclass('analytics.events_raw_202501') is null")" == t ]] || {
  echo "restore test: the migrated database already has the 2025-01 partition" >&2
  exit 1
}

good="$(cd "$work/good" && ls -- *Z.dump.gpg)"
pg17 "bash /repo/ops/db/restore.sh /w/good/${good}"
restored_counts="$(sql "$counts")"
restored_audit="$(sql "$audit")"
if [[ "$restored_counts" != "$source_counts" || "$restored_audit" != "$source_audit" ]]; then
  printf 'restore test: restored data differs\n source:   %s\n restored: %s\n' "$source_counts" "$restored_counts" >&2
  [[ "$restored_audit" == "$source_audit" ]] || echo " audit chain differs" >&2
  exit 1
fi
echo "restore test: row counts and audit chain match (${restored_counts})"

orphan="$(cd "$work/orphan" && ls -- *Z.dump.gpg)"
if pg17 "bash /repo/ops/db/restore.sh /w/orphan/${orphan}" 2>"$work/orphan.log"; then
  echo "restore test: a dump with an orphan row restored without error" >&2
  exit 1
fi
grep -q 'break foreign key' "$work/orphan.log" || {
  cat "$work/orphan.log" >&2
  echo "restore test: the orphan restore failed for another reason" >&2
  exit 1
}
left="$(sql "select sum((xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', schemaname, tablename), false, true, '')))[1]::text::bigint)
  from pg_tables where schemaname in (${SCHEMAS})")"
[[ "$left" == 0 ]] || {
  echo "restore test: the failed load left ${left} rows in the module tables" >&2
  exit 1
}
echo "restore test: an orphan row fails the load, and the module tables stay empty"
