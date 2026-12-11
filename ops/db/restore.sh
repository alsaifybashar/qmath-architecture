#!/usr/bin/env bash
# RB-01 step 3: load an encrypted off-site dump into a scratch Supabase project, never into prod.
# The scratch project must already have the migrations of the deployed commit applied: this loads data only,
# so roles, grants, event triggers and queues come from the migrations.
# Usage: restore.sh <dump.dump.gpg | s3://qmath-prod-offsite/pg_dump/<label>/<file>>
# Env: SCRATCH_DATABASE_URL, PROD_PROJECT_REF, BACKUP_PASSPHRASE. An s3:// source needs AWS credentials
# with s3:GetObject on pg_dump/*; the CI role is write-only by design.
set -euo pipefail

usage() {
  echo "usage: $0 <dump.dump.gpg | s3://bucket/key>" >&2
  exit 2
}

[[ $# -eq 1 ]] || usage
: "${SCRATCH_DATABASE_URL:?set SCRATCH_DATABASE_URL to the session pooler URL of the scratch project}"
: "${PROD_PROJECT_REF:?set PROD_PROJECT_REF so the script can refuse a prod target}"
: "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE to the dump passphrase}"

if [[ "$SCRATCH_DATABASE_URL" == *"$PROD_PROJECT_REF"* ]]; then
  echo "refusing: SCRATCH_DATABASE_URL points at the prod project" >&2
  exit 1
fi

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

source_arg="$1"
if [[ "$source_arg" == s3://* ]]; then
  src="${work}/$(basename "$source_arg")"
  aws s3 cp "$source_arg" "$src" --only-show-errors
else
  src="$source_arg"
fi
[[ -s "$src" ]] || {
  echo "dump not found or empty: $source_arg" >&2
  exit 1
}

plain="${work}/plain.dump"
gpg --batch --quiet --pinentry-mode loopback --decrypt --passphrase-fd 3 "$src" 3<<<"$BACKUP_PASSPHRASE" >"$plain"
pg_restore --list <"$plain" >/dev/null

# Migrations seed rows (platform.event_producers, platform.subscriptions). The dump carries the prod copies of
# those rows, so the scratch copies are emptied first to avoid duplicate keys.
truncate_sql="$(psql "$SCRATCH_DATABASE_URL" -v ON_ERROR_STOP=1 -tA -c "select 'truncate ' || string_agg(format('%I.%I', schemaname, tablename), ', ') || ';' from pg_tables where schemaname in (${schema_list})")"
psql "$SCRATCH_DATABASE_URL" -v ON_ERROR_STOP=1 -q -c "$truncate_sql"

echo "loading data from $(basename "$src") into the scratch project" >&2
pg_restore --data-only --no-owner --single-transaction --dbname="$SCRATCH_DATABASE_URL" <"$plain"

echo "data loaded. Run RB-05 before any cut-over." >&2
