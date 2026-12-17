#!/usr/bin/env bash
# `pnpm dev`: web on :3000, admin on :3001 and the SymPy grader on :8000, against the stack from `pnpm dev:setup`.
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/dev/stack.sh
[ -f apps/web/.env.local ] && [ -f apps/admin/.env.local ] || { echo "Run pnpm dev:setup first." >&2; exit 1; }

# The apps import the packages' dist output.
pnpm turbo run build --filter='./packages/*' --output-logs=errors-only
trap 'kill 0' EXIT
pnpm --filter @qmath/web exec next dev -p 3000 &
pnpm --filter @qmath/admin exec next dev -p 3001 &
if [ -x "$STACK/grader-venv/bin/python" ]; then
  GRADER_SECRET=$(sed -n 's/^GRADER_SECRET=//p' apps/web/.env.local) "$STACK/grader-venv/bin/python" scripts/dev/grader.py &
fi
wait -n
