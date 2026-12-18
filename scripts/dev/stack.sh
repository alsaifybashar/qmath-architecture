# Sourced by the scripts in scripts/dev: the separate local stack and how to reach it.
STACK=.local-dev
PROJECT_ID=qmath_localdev
MODULES=(profile content exams tutor analytics adaptive planner notifications gamification billing admin)
sb() { pnpm exec supabase --workdir "$STACK" "$@"; }
psql_db() { docker exec -i "supabase_db_$PROJECT_ID" psql -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
