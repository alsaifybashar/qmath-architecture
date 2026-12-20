#!/usr/bin/env bash
# RB-01 step 3: load an encrypted off-site dump pair into a scratch Supabase project, never into prod.
# The scratch project must already have the migrations of the deployed commit applied: this loads data only,
# so roles, grants, event triggers and queues come from the migrations.
# Usage: restore.sh <qmath-<label>-<stamp>.dump.gpg | s3://qmath-prod-offsite/pg_dump/<label>/qmath-<label>-<stamp>.dump.gpg>
#   The Auth dump of the same run (`-auth.dump.gpg`) must sit next to it. Both are required.
# Env: SCRATCH_DATABASE_URL, PROD_PROJECT_REF, DEV_PROJECT_REF, BACKUP_PASSPHRASE. An s3:// source needs AWS credentials
# with s3:GetObject on pg_dump/*; the CI role is write-only by design.
set -euo pipefail

usage() {
  echo "usage: $0 <dump.dump.gpg | s3://bucket/key.dump.gpg>" >&2
  exit 2
}

[[ $# -eq 1 ]] || usage
[[ "$1" == *.dump.gpg ]] || usage
: "${SCRATCH_DATABASE_URL:?set SCRATCH_DATABASE_URL to the session pooler URL of the scratch project}"
: "${PROD_PROJECT_REF:?set PROD_PROJECT_REF so the script can refuse a prod target}"
: "${DEV_PROJECT_REF:?set DEV_PROJECT_REF so the script can refuse a dev target}"
: "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE to the dump passphrase}"

# The load starts by truncating every module table, so only a scratch project is an acceptable target.
for ref in "$PROD_PROJECT_REF" "$DEV_PROJECT_REF"; do
  if [[ "$SCRATCH_DATABASE_URL" == *"$ref"* ]]; then
    echo "refusing: SCRATCH_DATABASE_URL points at the prod or dev project" >&2
    exit 1
  fi
done

export PGSSLMODE=require

module_schemas=(platform profile content exams tutor analytics adaptive planner notifications gamification billing admin)
printf -v schema_list "'%s'," "${module_schemas[@]}"
schema_list="${schema_list%,}"
found="$(psql "$SCRATCH_DATABASE_URL" -v ON_ERROR_STOP=1 -tA -c "select count(*) from pg_namespace where nspname in (${schema_list})")"
if [[ "$found" != "${#module_schemas[@]}" ]]; then
  echo "scratch project has ${found} of ${#module_schemas[@]} platform and module schemas: apply the migrations of the deployed commit first" >&2
  exit 1
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

main_enc="$1"
auth_enc="${1%.dump.gpg}-auth.dump.gpg"
if [[ "$main_enc" == s3://* ]]; then
  main_local="${work}/main.dump.gpg"
  auth_local="${work}/auth.dump.gpg"
  aws s3 cp "$main_enc" "$main_local" --only-show-errors
  aws s3 cp "$auth_enc" "$auth_local" --only-show-errors
else
  main_local="$main_enc"
  auth_local="$auth_enc"
fi
for f in "$main_local" "$auth_local"; do
  [[ -s "$f" ]] || {
    echo "dump not found or empty: $f" >&2
    exit 1
  }
done

decrypt() {
  gpg --batch --quiet --pinentry-mode loopback --decrypt --passphrase-fd 3 "$1" 3<<<"$BACKUP_PASSPHRASE" >"$2"
  pg_restore --list <"$2" >/dev/null
}
main_plain="${work}/main.dump"
auth_plain="${work}/auth.dump"
decrypt "$main_local" "$main_plain"
decrypt "$auth_local" "$auth_plain"

# Migrations seed rows (platform.event_producers, platform.subscriptions). The dump carries the prod copies of
# those rows, so the scratch copies are emptied first to avoid duplicate keys. Auth rows are replaced the same way.
tables="$(psql "$SCRATCH_DATABASE_URL" -v ON_ERROR_STOP=1 -tA -c "select string_agg(format('%I.%I', schemaname, tablename), ', ') from pg_tables where schemaname in (${schema_list})")"
[[ -n "$tables" ]] || {
  echo "no tables found in the platform and module schemas of the scratch project" >&2
  exit 1
}
psql "$SCRATCH_DATABASE_URL" -v ON_ERROR_STOP=1 -q -c "truncate ${tables}, auth.users, auth.identities, auth.mfa_factors cascade;"

echo "loading Auth users from $(basename "$auth_enc") into the scratch project" >&2
pg_restore --data-only --no-owner --single-transaction --dbname="$SCRATCH_DATABASE_URL" "$auth_plain"

# The module data loads in one transaction with session_replication_role = replica, which Supabase lets `postgres`
# set (supautils), so no ordinary or foreign-key trigger fires during the load:
# - the dump is a full dump in alphabetical order, so a child table (content.item_versions) loads before its parent;
# - the row guards (exams.guard_student_writes and others) would reject copied rows;
# - admin.audit_log_chain would rewrite ts, seq, exported_at, retain_until and the hashes, breaking the restored chain
#   and marking exported rows for export again;
# - updated_at and outbox triggers would change or check the copied rows.
# The dump is one consistent snapshot, so the rows are what prod held. Every foreign key of the module schemas is
# then checked in the same transaction, which rolls back on any orphan, or if it found no foreign key to check.
fk_check="$(
  cat <<SQL
set session_replication_role = origin;
-- main.sql sets client_min_messages = warning; the count below must reach the log.
set client_min_messages = notice;
do \$\$
declare
  fk record;
  orphans bigint;
  checked integer := 0;
begin
  for fk in
    select c.conname, c.conrelid::regclass as child, c.confrelid::regclass as parent,
      (select string_agg(format('c.%I', a.attname), ', ' order by k.n) from unnest(c.conkey) with ordinality k(att, n)
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.att) as child_cols,
      (select string_agg(format('p.%I', a.attname), ', ' order by k.n) from unnest(c.confkey) with ordinality k(att, n)
         join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.att) as parent_cols
    from pg_constraint c
    where c.contype = 'f' and c.conparentid = 0 and c.connamespace::regnamespace::text in (${schema_list})
  loop
    execute format('select count(*) from %s c where row(%s) is not null and not exists (select 1 from %s p where row(%s) = row(%s))',
      fk.child, fk.child_cols, fk.parent, fk.parent_cols, fk.child_cols) into orphans;
    if orphans > 0 then
      raise exception 'restore: % rows of % break foreign key %', orphans, fk.child, fk.conname;
    end if;
    checked := checked + 1;
  end loop;
  if checked = 0 then
    raise exception 'restore: found no foreign key to check in the module schemas';
  end if;
  raise notice 'restore: checked % foreign keys, no orphan rows', checked;
end
\$\$;
SQL
)"

# analytics.events_raw keeps one partition per month, and a scratch project migrated later lacks the older months
# the dump holds. Create every month the dump names, with the bounds analytics.create_partitions uses.
months="$(pg_restore --list "$main_plain" | sed -n 's/.* TABLE DATA analytics events_raw_\([0-9]\{6\}\) .*/\1/p' | paste -sd, -)"
partitions="$(
  cat <<SQL
do \$\$
declare
  ym text;
  m timestamp;
begin
  foreach ym in array string_to_array('${months}', ',') loop
    m := to_date(ym, 'YYYYMM')::timestamp;
    execute format('create table if not exists analytics.%I partition of analytics.events_raw for values from (%L) to (%L)',
      'events_raw_' || ym, m at time zone 'UTC', (m + interval '1 month') at time zone 'UTC');
  end loop;
end
\$\$;
SQL
)"

# psql applies --single-transaction only to -c and -f, never to SQL on stdin, so the data goes to a file first: a
# failure anywhere, or a killed pg_restore, leaves no table half loaded.
pg_restore --data-only --no-owner --file="${work}/main.sql" "$main_plain"
echo "loading module data from $(basename "$main_enc") into the scratch project" >&2
psql "$SCRATCH_DATABASE_URL" -1 -q -v ON_ERROR_STOP=1 -c "$partitions" -c 'set session_replication_role = replica' \
  -f "${work}/main.sql" -c "$fk_check" >/dev/null

echo "data loaded. Run RB-05 before any cut-over." >&2
