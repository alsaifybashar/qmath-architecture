#!/usr/bin/env bash
# Nightly off-site dump (README §12.2). Usage: backup.sh prod|dev
# Env: SOURCE_DATABASE_URL, BACKUP_PASSPHRASE, OFFSITE_BUCKET. Needs pg_dump 17, gpg and the AWS CLI.
set -euo pipefail

# Must match supabase/config.toml (major_version). pg_dump refuses to dump a newer server.
readonly PG_MAJOR=17

# Supabase-managed schemas. Their owner is the Supabase platform, so a non-superuser restore cannot write them.
# Auth users are restored another way (runbook RB-01). Storage files are not in the database.
readonly EXCLUDED_SCHEMAS=(
  auth storage extensions graphql graphql_public realtime _realtime supabase_functions supabase_migrations
  vault pgsodium pgsodium_masks net cron pgmq pgmq_public pgbouncer _analytics _supavisor
)

label="${1:-}"
case "$label" in
  prod | dev) ;;
  *)
    echo "usage: $0 prod|dev" >&2
    exit 2
    ;;
esac
: "${SOURCE_DATABASE_URL:?set SOURCE_DATABASE_URL}"
: "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE}"
: "${OFFSITE_BUCKET:?set OFFSITE_BUCKET}"

major="$(pg_dump --version | awk '{split($3, v, "."); print v[1]}')"
if [[ "$major" != "$PG_MAJOR" ]]; then
  echo "pg_dump is major ${major}; this script needs ${PG_MAJOR}" >&2
  exit 1
fi

export PGSSLMODE=require

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

name="qmath-${label}-$(date -u +%Y%m%dT%H%M%SZ).dump.gpg"
dump="${work}/${name}"

excludes=()
for schema in "${EXCLUDED_SCHEMAS[@]}"; do
  excludes+=("--exclude-schema=${schema}")
done

pg_dump --format=custom --no-owner "${excludes[@]}" "$SOURCE_DATABASE_URL" \
  | gpg --batch --yes --quiet --pinentry-mode loopback --symmetric --cipher-algo AES256 \
      --passphrase-fd 3 --output "$dump" 3<<<"$BACKUP_PASSPHRASE"

gpg --batch --quiet --pinentry-mode loopback --decrypt --passphrase-fd 3 "$dump" 3<<<"$BACKUP_PASSPHRASE" \
  | pg_restore --list >/dev/null

key="pg_dump/${label}/${name}"
aws s3 cp "$dump" "s3://${OFFSITE_BUCKET}/${key}" --sse AES256 --checksum-algorithm SHA256 --only-show-errors

echo "uploaded s3://${OFFSITE_BUCKET}/${key} ($(stat -c %s "$dump") bytes, sha256 $(sha256sum "$dump" | cut -d' ' -f1))"
