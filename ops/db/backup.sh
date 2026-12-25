#!/usr/bin/env bash
# Nightly off-site dump (README §12.2). Usage: backup.sh prod|dev
# Writes two encrypted dumps per run under the same timestamp: the data of the platform and module schemas, and the
# Supabase Auth tables that profile.identity_map depends on (`-auth.dump.gpg`). restore.sh needs both.
# Env: SOURCE_DATABASE_URL, BACKUP_PASSPHRASE, OFFSITE_BUCKET. Needs pg_dump 17, gpg and the AWS CLI.
# BACKUP_LOCAL_DIR (tests only, ops/db/restore-test.sh): write the two files there instead of uploading them.
set -euo pipefail

# Must match supabase/config.toml (major_version). pg_dump refuses to dump a newer server.
readonly PG_MAJOR=17

# Supabase-managed schemas. Their owner is the Supabase platform, so a non-superuser restore cannot write them.
# Auth tables are dumped separately (AUTH_TABLES below). Storage files are not in the database.
readonly EXCLUDED_SCHEMAS=(
  auth storage extensions graphql graphql_public realtime _realtime supabase_functions supabase_migrations
  vault pgsodium pgsodium_masks net cron pgmq pgmq_public pgbouncer _analytics _supavisor
)
readonly AUTH_TABLES=(auth.users auth.identities auth.mfa_factors)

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
: "${BACKUP_LOCAL_DIR:=}"
[[ -n "$BACKUP_LOCAL_DIR" ]] || : "${OFFSITE_BUCKET:?set OFFSITE_BUCKET}"

major="$(pg_dump --version | awk '{split($3, v, "."); print v[1]}')"
if [[ "$major" != "$PG_MAJOR" ]]; then
  echo "pg_dump is major ${major}; this script needs ${PG_MAJOR}" >&2
  exit 1
fi

export PGSSLMODE=require

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
main_name="qmath-${label}-${stamp}.dump.gpg"
auth_name="qmath-${label}-${stamp}-auth.dump.gpg"

excludes=()
for schema in "${EXCLUDED_SCHEMAS[@]}"; do
  excludes+=("--exclude-schema=${schema}")
done

# Encrypts the pg_dump output to $1 and checks that the decrypted archive reads back. pg_restore --list stops after the
# table of contents; cat reads the rest, so gpg checks the whole file and does not fail on a closed pipe.
dump_encrypted() {
  local out="$1"
  shift
  pg_dump --format=custom --no-owner "$@" "$SOURCE_DATABASE_URL" \
    | gpg --batch --yes --quiet --pinentry-mode loopback --symmetric --cipher-algo AES256 \
        --passphrase-fd 3 --output "$out" 3<<<"$BACKUP_PASSPHRASE"
  gpg --batch --quiet --pinentry-mode loopback --decrypt --passphrase-fd 3 "$out" 3<<<"$BACKUP_PASSPHRASE" \
    | { pg_restore --list >/dev/null && cat >/dev/null; }
}

upload() {
  local file="$1" name="$2"
  if [[ -n "$BACKUP_LOCAL_DIR" ]]; then
    cp "$file" "${BACKUP_LOCAL_DIR}/${name}"
    return
  fi
  aws s3 cp "$file" "s3://${OFFSITE_BUCKET}/pg_dump/${label}/${name}" --sse AES256 --checksum-algorithm SHA256 --only-show-errors
  echo "uploaded s3://${OFFSITE_BUCKET}/pg_dump/${label}/${name} ($(stat -c %s "$file") bytes, sha256 $(sha256sum "$file" | cut -d' ' -f1))"
}

auth_args=(--data-only)
for table in "${AUTH_TABLES[@]}"; do
  auth_args+=("--table=${table}")
done

dump_encrypted "${work}/${main_name}" "${excludes[@]}"
dump_encrypted "${work}/${auth_name}" "${auth_args[@]}"

upload "${work}/${main_name}" "$main_name"
upload "${work}/${auth_name}" "$auth_name"
