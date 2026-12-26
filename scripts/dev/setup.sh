#!/usr/bin/env bash
# `pnpm dev:setup`: a local Supabase stack of its own (project `qmath_localdev`, ports 5532x), separate from the
# `qmath` stack that `pnpm db:start` and the pgTAP tests use. Applies the migrations, creates the module login roles
# and Vault secrets, writes apps/*/.env.local, and seeds synthetic users and content. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/dev/stack.sh

mkdir -p "$STACK/supabase"
# The repo's config with a separate project id and ports; migrations are linked, never copied.
sed -e "s/^project_id = .*/project_id = \"$PROJECT_ID\"/" \
    -e 's/^port = 54321/port = 55321/' -e 's/^port = 54322/port = 55322/' -e 's/^shadow_port = 54320/shadow_port = 55320/' \
    -e '/^\[db.seed\]/,/^$/s/^enabled = true/enabled = false/' \
    supabase/config.toml > "$STACK/supabase/config.toml"
printf '\n[studio]\nport = 55323\n\n[local_smtp]\nport = 55324\n' >> "$STACK/supabase/config.toml"
ln -sfn "$PWD/supabase/migrations" "$STACK/supabase/migrations"
# Copied: the CLI refuses a mail template outside its project folder.
rm -rf "$STACK/supabase/templates" && cp -r supabase/templates "$STACK/supabase/templates"

sb start
# A stack that already ran keeps its database, so `start` alone would leave out newer migrations.
sb migration up --local
eval "$(sb status -o env | sed -n 's/^\([A-Z0-9_]*\)=/export \1=/p')"
export DB_PORT=55322

secret() { openssl rand -hex 32; }
role_sql=""
# admin_consumer: the narrow role web uses for the admin consumer and its queue metrics (D-01).
for m in "${MODULES[@]}" admin_consumer; do
  pw=$(secret)
  export "PW_${m^^}=$pw"
  role_sql+="do \$\$ begin
  if not exists (select 1 from pg_roles where rolname = 'qm_${m}_login') then create role qm_${m}_login login noinherit; end if;
end \$\$;
alter role qm_${m}_login password '$pw';
grant qm_${m} to qm_${m}_login;
"
done
psql_db <<<"$role_sql" >/dev/null

export CONSUMER_SECRET=$(secret) GRADER_SECRET=$(secret) ENTITLEMENT_KEY=$(secret) UNSUBSCRIBE_SECRET=$(secret) CRON_SECRET=$(secret)
# Signed with the local stack's key; hosted projects mint it as in platform-setup.md step 1.10.
export PREMIUM_READ_TOKEN=$(sb gen bearer-jwt --role qm_content_premium_reader --valid-for 8760h --payload '{"aud":"qm-content-premium"}')
# pg_cron and pg_net run inside Docker: host.docker.internal is the host, where `pnpm dev` serves the web app.
psql_db >/dev/null <<SQL
with v(name, value) as (values ('qmath_app_base_url', 'http://host.docker.internal:3000'), ('qmath_consumer_secret', '$CONSUMER_SECRET'))
select case when s.id is null then vault.create_secret(v.value, v.name)::text else vault.update_secret(s.id, v.value)::text end
  from v left join vault.secrets s using (name);
SQL
for app in web admin; do
  perl -pe 's/\$\{(\w+)\}/exists $ENV{$1} ? $ENV{$1} : die "unset: $1\n"/ge' "apps/$app/.env.local.example" > "apps/$app/.env.local"
  chmod 600 "apps/$app/.env.local"
done

# Synthetic users through the Auth admin API (local service_role key, setup only). The first password sign-in runs the
# access-token hook, which creates the identity_map row and emits user.created, as in production.
user() {
  local email=$1 password=$2
  curl -fsS -o /dev/null -X POST "$API_URL/auth/v1/admin/users" -H "apikey: $SERVICE_ROLE_KEY" -H "authorization: Bearer $SERVICE_ROLE_KEY" \
    -H 'content-type: application/json' -d "{\"email\":\"$email\",\"password\":\"$password\",\"email_confirm\":true}" 2>/dev/null ||
    curl -fsS -o /dev/null -X PUT "$API_URL/auth/v1/admin/users/$(psql_db -tA -c "select id from auth.users where email = '$email'")" \
      -H "apikey: $SERVICE_ROLE_KEY" -H "authorization: Bearer $SERVICE_ROLE_KEY" -H 'content-type: application/json' \
      -d "{\"password\":\"$password\"}"
  curl -fsS -o /dev/null -X POST "$API_URL/auth/v1/token?grant_type=password" -H "apikey: $ANON_KEY" -H 'content-type: application/json' \
    -d "{\"email\":\"$email\",\"password\":\"$password\"}"
}
student_pw=$(secret | cut -c1-20) admin_pw=$(secret | cut -c1-20)
user student@qmath.test "$student_pw"
user admin@qmath.test "$admin_pw"
admin_uid=$(psql_db -tA -c "select m.user_id from profile.identity_map m join auth.users u on u.id = m.auth_user_id where u.email = 'admin@qmath.test'")
psql_db -v admin_uid="$admin_uid" < scripts/dev/seed.sql

# The grader's own toolchain (services/grader/README.md). Without it, exam answers that need SymPy stay deferred.
venv="$STACK/grader-venv"
if [ -x "$venv/bin/python" ] || { command -v uv >/dev/null && uv venv -q -p "$(cat services/grader/.python-version)" "$venv"; }; then
  uv pip install -q -p "$venv/bin/python" -r services/grader/requirements.txt
else
  echo "uv not found: the SymPy grader will not run locally (see docs/operations/local-dev.md)." >&2
fi

umask 077
cat > "$STACK/logins.txt" <<EOF
Web    http://127.0.0.1:3000   student@qmath.test  $student_pw
Admin  http://127.0.0.1:3001   admin@qmath.test    $admin_pw   (enrol TOTP on first sign-in)
Studio $STUDIO_URL   Mail $MAILPIT_URL
EOF
echo; cat "$STACK/logins.txt"; echo "Saved in $STACK/logins.txt. Next: pnpm dev"
