begin;
select plan(46);

-- Schemas and roles exist.
select has_schema(s, format('schema %s exists', s))
from unnest(array['platform', 'profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner',
                  'notifications', 'gamification', 'billing', 'admin']) as s;

select has_role('qm_' || m, format('role qm_%s exists', m))
from unnest(array['profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner',
                  'notifications', 'gamification', 'billing', 'admin']) as m;

create temporary table modules(m) on commit drop as
  select unnest(array['profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner',
                      'notifications', 'gamification', 'billing', 'admin']);
create temporary table schemas(s) on commit drop as
  select m from modules union all select 'platform';

select is(
  (select count(*)::int from pg_roles r join modules on r.rolname = 'qm_' || m
   where r.rolcanlogin or r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolinherit),
  0,
  'module roles cannot log in and have no superuser, bypassrls, createrole, createdb or inherit'
);

select is(
  (select count(*)::int from pg_auth_members am
   join pg_roles r on r.oid = am.member join modules on r.rolname = 'qm_' || m),
  0,
  'no module role is a member of another role'
);

-- Privilege matrix: each module role has USAGE on its own schema only, and CREATE nowhere.
select is(
  (select count(*)::int from modules, schemas
   where s <> m and (has_schema_privilege('qm_' || m, s, 'USAGE') or has_schema_privilege('qm_' || m, s, 'CREATE'))),
  0,
  'no module role has USAGE or CREATE on another module schema or on platform'
);

select is(
  (select count(*)::int from modules where has_schema_privilege('qm_' || m, m, 'USAGE')),
  11,
  'every module role has USAGE on its own schema'
);

select is(
  (select count(*)::int from modules where has_schema_privilege('qm_' || m, m, 'CREATE')),
  0,
  'no module role can create objects in its own schema; only migrations do'
);

select is(
  (select count(*)::int from schemas, unnest(array['public', 'anon', 'authenticated', 'service_role']) as g
   where has_schema_privilege(g, s, 'USAGE') or has_schema_privilege(g, s, 'CREATE')),
  0,
  'public, anon, authenticated and service_role have no access to module schemas or platform'
);

-- RLS by default: tables get RLS when they are created, even if the migration forgets it.
select is(
  (select evtenabled::text from pg_event_trigger where evtname = 'qm_enable_rls_on_new_tables'),
  'O',
  'the RLS-by-default event trigger is installed and enabled'
);

create table profile.iso_probe (id text primary key, user_id text not null);
create table platform.iso_probe (id text primary key);
create table content.iso_ctas as select 1 as x;

select ok(
  (select relrowsecurity from pg_class where oid = 'profile.iso_probe'::regclass),
  'CREATE TABLE in a module schema enables RLS'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'content.iso_ctas'::regclass),
  'CREATE TABLE AS in a module schema enables RLS'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'platform.iso_probe'::regclass),
  'CREATE TABLE in platform enables RLS'
);

create table public.iso_probe_outside (id text);
select ok(
  not (select relrowsecurity from pg_class where oid = 'public.iso_probe_outside'::regclass),
  'the trigger leaves schemas outside the module set alone'
);

-- Default privileges reach tables created after the migration.
select ok(
  has_table_privilege('qm_profile', 'profile.iso_probe', 'SELECT, INSERT, UPDATE, DELETE'),
  'the owning module role gets DML on new tables in its schema'
);
select ok(
  not has_table_privilege('qm_profile', 'profile.iso_probe', 'TRUNCATE')
    and not has_table_privilege('qm_profile', 'profile.iso_probe', 'REFERENCES')
    and not has_table_privilege('qm_profile', 'profile.iso_probe', 'TRIGGER'),
  'the owning module role gets no TRUNCATE, REFERENCES or TRIGGER'
);

-- Behaviour: the owner works through its policy, everyone else is denied by the database.
create policy iso_probe_module on profile.iso_probe for all to qm_profile using (true) with check (true);
-- pgTAP lives in `extensions`; the roles under test need it to report results. Rolled back with the test.
grant usage on schema extensions to qm_profile, qm_content;

set local role qm_profile;
select lives_ok(
  $$insert into profile.iso_probe values ('01JTESTPROBE0000000000000A', '01JTESTUSER00000000000000A')$$,
  'qm_profile can insert into its own schema'
);
select is((select count(*)::int from profile.iso_probe), 1, 'qm_profile can read its own schema');
select throws_ok(
  $$create table profile.iso_sneaky (id text)$$, '42501', null,
  'qm_profile cannot create tables, even in its own schema'
);
select throws_ok($$select * from platform.iso_probe$$, '42501', null, 'qm_profile cannot read platform');
reset role;

set local role qm_content;
select throws_ok($$select * from profile.iso_probe$$, '42501', null, 'qm_content cannot read the profile schema');
select throws_ok(
  $$insert into profile.iso_probe values ('01JTESTPROBE0000000000000B', '01JTESTUSER00000000000000B')$$,
  '42501', null,
  'qm_content cannot write the profile schema'
);
select is((select count(*)::int from content.iso_ctas), 0,
  'with RLS on and no policy, even the owning module role sees no rows'
);
reset role;

set local role authenticated;
select throws_ok($$select * from profile.iso_probe$$, '42501', null, 'a student session cannot read module schemas');
reset role;

set local role anon;
select throws_ok($$select * from profile.iso_probe$$, '42501', null, 'an anonymous session cannot read module schemas');
reset role;

-- Backstop over the end state of all migrations: no table in a module schema or platform lacks RLS.
select is(
  (select coalesce(string_agg(n.nspname || '.' || c.relname, ', '), '')
   from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('r', 'p') and n.nspname in (select s from schemas) and not c.relrowsecurity),
  '',
  'every table in the module schemas and platform has RLS enabled'
);

select * from finish();
rollback;
