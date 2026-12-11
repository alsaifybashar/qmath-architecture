-- Maintenance state reaches modules by events (README §4.5): admin emits config.deployed after writing
-- admin.maintenance, and every module with student routes keeps its own copy in <module>.maintenance_state, which its
-- routes read through a 30 s cache. Modules never read the admin schema.
insert into platform.subscriptions (detail_type, queue)
select 'config.deployed', q
from unnest(array['profile_events', 'content_events', 'exams_events', 'tutor_events', 'adaptive_events',
                  'planner_events', 'notifications_events', 'gamification_events', 'billing_events']) as q
on conflict do nothing;

do $$
declare
  m text;
begin
  foreach m in array array['profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner', 'notifications',
                           'gamification', 'billing'] loop
    execute format($t$
      create table if not exists %1$I.maintenance_state (
        module text primary key check (module = %2$L),
        enabled boolean not null default false,
        version text not null,
        event_time timestamptz not null,
        updated_at timestamptz not null default now()
      )$t$, m, m);
    execute format($p$create policy maintenance_state_system on %1$I.maintenance_state for all to %2$I
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$,
      m, 'qm_' || m);
  end loop;
end
$$;
