-- Module schemas, module roles and RLS by default (README §4.3, ADR-0043).
--
-- Each of the 11 modules owns one schema and one NOLOGIN role `qm_<module>` with USAGE and DML on that schema only.
-- The app connects through a per-environment login role that is a member of exactly one module role; its password
-- lives in the environment, never in a migration. `platform` holds the dispatcher and subscriptions (PLT-03) and
-- grants nothing to module roles. Migrations run as `postgres`, which owns every object; module roles never get
-- CREATE, so schema changes go through migrations only.

do $$
declare
  m text;
  s text;
begin
  foreach s in array array['platform', 'profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner',
                            'notifications', 'gamification', 'billing', 'admin']
  loop
    execute format('create schema if not exists %I authorization postgres', s);
    execute format('revoke all on schema %I from public, anon, authenticated, service_role', s);
  end loop;

  foreach m in array array['profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner',
                            'notifications', 'gamification', 'billing', 'admin']
  loop
    if not exists (select 1 from pg_roles where rolname = 'qm_' || m) then
      execute format('create role %I nologin noinherit nocreatedb nocreaterole nobypassrls', 'qm_' || m);
    end if;
    -- Postgres 16+ gives the creating non-superuser only ADMIN on a new role. SET lets migrations and tests act
    -- as the module role; INHERIT stays off so `postgres` never gains module privileges implicitly.
    execute format('grant %I to postgres with inherit false, set true', 'qm_' || m);
    execute format('grant usage on schema %I to %I', m, 'qm_' || m);
    execute format('grant select, insert, update, delete on all tables in schema %I to %I', m, 'qm_' || m);
    execute format('grant usage, select on all sequences in schema %I to %I', m, 'qm_' || m);
    execute format('alter default privileges for role postgres in schema %I grant select, insert, update, delete on tables to %I', m, 'qm_' || m);
    execute format('alter default privileges for role postgres in schema %I grant usage, select on sequences to %I', m, 'qm_' || m);
    execute format('alter default privileges for role postgres in schema %I grant execute on functions to %I', m, 'qm_' || m);
  end loop;
end
$$;

-- Every table created in a module schema or `platform` gets RLS at creation time, so a migration that forgets
-- `enable row level security` still denies by default. The isolation tests check the end state as a backstop.
create or replace function platform.enable_rls_on_new_tables()
returns event_trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  obj record;
begin
  for obj in
    select * from pg_event_trigger_ddl_commands()
    where object_type in ('table', 'partitioned table')
      and schema_name in ('platform', 'profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner',
                          'notifications', 'gamification', 'billing', 'admin')
  loop
    execute format('alter table %s enable row level security', obj.object_identity);
  end loop;
end
$$;

revoke all on function platform.enable_rls_on_new_tables() from public;

do $$
begin
  if not exists (select 1 from pg_event_trigger where evtname = 'qm_enable_rls_on_new_tables') then
    create event trigger qm_enable_rls_on_new_tables
      on ddl_command_end
      when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      execute function platform.enable_rls_on_new_tables();
  end if;
end
$$;
