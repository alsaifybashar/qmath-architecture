#!/usr/bin/env bash
# `pnpm dev`: web on :3000, admin on :3001 and the SymPy grader on :8000, against the stack from `pnpm dev:setup`.
# `pnpm dev start` serves production builds instead, with the CSP that production enforces: the e2e suites need it.
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/dev/stack.sh
[ -f apps/web/.env.local ] && [ -f apps/admin/.env.local ] || { echo "Run pnpm dev:setup first." >&2; exit 1; }

# The apps import the packages' dist output.
pnpm turbo run build --filter='./packages/*' --output-logs=errors-only
mode=${1:-dev}
trap 'kill 0' EXIT
if [ "$mode" = start ]; then
  # Not through turbo: its cache does not see .env.local, which the build reads.
  pnpm --filter @qmath/web --filter @qmath/admin exec next build
  # Asset uploads go to a Storage host of their own, as on a hosted project. It never resolves; the admin suite answers for it.
  admin_env=(env SUPABASE_S3_ENDPOINT=https://storage.qmath.test/storage/v1/s3 SUPABASE_S3_ACCESS_KEY_ID=e2e SUPABASE_S3_SECRET_ACCESS_KEY=e2e)
fi
pnpm --filter @qmath/web exec next "$mode" -p 3000 &
"${admin_env[@]:-env}" pnpm --filter @qmath/admin exec next "$mode" -p 3001 &
if [ -x "$STACK/grader-venv/bin/python" ]; then
  GRADER_SECRET=$(sed -n 's/^GRADER_SECRET=//p' apps/web/.env.local) "$STACK/grader-venv/bin/python" scripts/dev/grader.py &
fi
wait -n
