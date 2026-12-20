#!/usr/bin/env bash
# Local load run (QA-02): the shared `qmath` Supabase stack from `pnpm db:start` and a production build of apps/web on
# 127.0.0.1:$PORT. Seeds the synthetic course of scripts/dev/seed.sql plus a one-question exam, publishes them through
# the real publisher, creates $USERS synthetic students and runs scenarios.js in k6 (Docker, pinned by digest).
# Results go to tests/load/out/. Never reaches a hosted service: every URL is checked to be loopback.
#   pnpm --filter @qmath/web build && bash tests/load/local.sh   (hold the shared-stack lock while it runs)
set -euo pipefail
cd "$(dirname "$0")/../.."
PORT=${PORT:-3100} USERS=${USERS:-120} PROFILE=${PROFILE:-local}
K6_IMAGE=grafana/k6@sha256:3656673de3f30424e8ebcfa46acd9558d83b6a43612d0f668ffeac953950c6c7 # k6 v1.4.2
OUT=tests/load/out
MODULES=(profile content exams tutor analytics adaptive planner notifications gamification billing admin)
mkdir -p "$OUT"

eval "$(pnpm exec supabase status -o env 2>/dev/null | sed -n 's/^\([A-Z0-9_]*\)=/export \1=/p')"
[[ "$API_URL" == http://127.0.0.1:* ]] || { echo "supabase status: $API_URL is not the local stack" >&2; exit 1; }
db() { docker exec -i -e PGOPTIONS="-c client_min_messages=warning" supabase_db_qmath psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
secret() { openssl rand -hex 32; }

# Module login roles, as scripts/dev/setup.sh creates them; fresh passwords each run.
sql=""
for m in "${MODULES[@]}"; do
  pw=$(secret); export "PW_${m^^}=$pw"
  sql+="do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'qm_${m}_login') then
  create role qm_${m}_login login noinherit; end if; end \$\$;
alter role qm_${m}_login password '$pw'; grant qm_${m} to qm_${m}_login;
"
done
db <<<"$sql"

# Synthetic content: the dev seed (its admin ID belongs to no account) and the e2e exam (tests/e2e/journeys/journey.ts).
db -v admin_uid=01JDEVSEEDADM1N00000000000 < scripts/dev/seed.sql >/dev/null
db <<'SQL'
insert into content.items (id, course_id, item_type, question_id, topic_ids, created_by)
select '01JE2EEXAMQ000000000000000', id, 'examQuestion', '01JDEVSEEDEXERC1SE10000000', array['01JDEVSEEDT0P1C10000000000'], created_by
  from content.courses where id = '01JDEVSEEDC0VRSE0000000000'
on conflict do nothing;
insert into content.item_versions (item_id, version, locale, status, body, author_id, reviewer_id, reviewed_at)
select i.id, 1, l.locale, 'approved', jsonb_build_object('markdown', q.stem ->> l.locale), i.created_by, '01JDEVSEEDREV1EWER00000000', now()
  from content.items i join content.questions q on q.question_id = i.question_id and q.version = 1, unnest(array['en', 'sv']) as l(locale)
 where i.id = '01JE2EEXAMQ000000000000000'
on conflict do nothing;
with jobs as (
  insert into content.publish_jobs (id, item_id, version, requested_by)
  select admin.new_ulid(), id, 1, created_by from content.items i
   where id = '01JE2EEXAMQ000000000000000' and not exists (select 1 from content.publish_jobs j where j.item_id = i.id and j.version = 1)
  returning id
)
select pgmq.send('content_publish', jsonb_build_object('jobId', id)) from jobs;
insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count, pass_ratio)
values ('01JE2EEXAMT000000000000000', '01JDEVSEEDC0VRSE0000000000', 1, '{"en": "Limits check (load)", "sv": "Gränsvärden (last)"}', 600, 1, 0.5)
on conflict do nothing;
SQL

export CONSUMER_SECRET=$(secret) BASE_URL=http://127.0.0.1:$PORT
url() { echo "postgresql://qm_${1}_login:$2@127.0.0.1:54322/postgres"; }
env -i PATH="$PATH" HOME="$HOME" NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 \
  NEXT_PUBLIC_SUPABASE_URL="$API_URL" SUPABASE_ANON_KEY="$ANON_KEY" APP_BASE_URL="$BASE_URL" CONSUMER_SECRET="$CONSUMER_SECRET" \
  PROFILE_DATABASE_URL="$(url profile "$PW_PROFILE")" CONTENT_DATABASE_URL="$(url content "$PW_CONTENT")" \
  EXAMS_DATABASE_URL="$(url exams "$PW_EXAMS")" TUTOR_DATABASE_URL="$(url tutor "$PW_TUTOR")" \
  ANALYTICS_DATABASE_URL="$(url analytics "$PW_ANALYTICS")" ADAPTIVE_DATABASE_URL="$(url adaptive "$PW_ADAPTIVE")" \
  PLANNER_DATABASE_URL="$(url planner "$PW_PLANNER")" NOTIFICATIONS_DATABASE_URL="$(url notifications "$PW_NOTIFICATIONS")" \
  GAMIFICATION_DATABASE_URL="$(url gamification "$PW_GAMIFICATION")" BILLING_DATABASE_URL="$(url billing "$PW_BILLING")" \
  ADMIN_DATABASE_URL="$(url admin "$PW_ADMIN")" GRADER_SECRET="$(secret)" CONTENT_ENTITLEMENT_KEYS="$(secret)" \
  SUPABASE_S3_ENDPOINT="$STORAGE_S3_URL" SUPABASE_S3_REGION="$S3_PROTOCOL_REGION" \
  SUPABASE_S3_ACCESS_KEY_ID="$S3_PROTOCOL_ACCESS_KEY_ID" SUPABASE_S3_SECRET_ACCESS_KEY="$S3_PROTOCOL_ACCESS_KEY_SECRET" \
  pnpm --filter @qmath/web exec next start -H 127.0.0.1 -p "$PORT" > "$OUT/web.log" 2>&1 &
web=$!
trap 'kill $web 2>/dev/null; pkill -f "next start -H 127.0.0.1 -p $PORT" 2>/dev/null || true' EXIT
for _ in $(seq 60); do curl -fsS -o /dev/null "$BASE_URL/api/content/v1/health" && break; sleep 1; done

# Publish through the real path: the content-publish job, then the exams consumer projects the questions.
for _ in $(seq 20); do
  node tests/load/internal.mjs jobs content-publish
  db -c 'select platform.dispatch_outbox()' >/dev/null
  node tests/load/internal.mjs consumers exams
  [ "$(db -tA -c "select count(*) from exams.question_bank where unpublished_at is null and item_id in
      ('01JDEVSEEDEXERC1SE10000000', '01JE2EEXAMQ000000000000000')")" = 2 ] && break
  sleep 1
done

node tests/load/users.mjs "$USERS" "$OUT/users.json"
docker run --rm --network host -u "$(id -u)" -v "$PWD/tests/load:/load:ro" -v "$PWD/$OUT:/out" "$K6_IMAGE" run --no-usage-report \
  -e BASE_URL="$BASE_URL" -e PROFILE="$PROFILE" -e USERS_FILE=/out/users.json \
  --summary-export /out/summary.json /load/scenarios.js | tee "$OUT/k6.txt"
