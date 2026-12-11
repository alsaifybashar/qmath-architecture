-- Idempotency keys (api.md §2.5): one `<module>.idempotency_keys` table per module schema, written by @qmath/modules
-- through the module role as system work. Rows expire after 24 h, or 30 d for Stripe operations, and the nightly purge
-- removes them. Stored responses can hold personal data, so rows carry the caller's user_id and each module's
-- user.deleted handler deletes them (eraseIdempotencyKeys).
do $$
declare
  m text;
begin
  foreach m in array array['profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner', 'notifications',
                           'gamification', 'billing', 'admin'] loop
    execute format($t$
      create table if not exists %1$I.idempotency_keys (
        scoped_key text primary key check (char_length(scoped_key) <= 200),
        user_id text check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
        tenant_id text not null default 'b2c',
        status text not null check (status in ('in_progress', 'completed')),
        body_hash text not null check (body_hash ~ '^[0-9a-f]{64}$'),
        result jsonb,
        expires_at timestamptz not null,
        created_at timestamptz not null default now()
      )$t$, m);
    execute format('create index if not exists idempotency_keys_expiry on %I.idempotency_keys (expires_at)', m);
    execute format('create index if not exists idempotency_keys_user on %I.idempotency_keys (user_id)', m);
    execute format($p$create policy idempotency_keys_system on %1$I.idempotency_keys for all to %2$I
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$,
      m, 'qm_' || m);
  end loop;
end
$$;

create or replace function platform.purge_idempotency_keys()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  m text;
  n integer;
  total integer := 0;
begin
  for m in select c.relnamespace::regnamespace::text from pg_class c
           where c.relname = 'idempotency_keys' and c.relkind = 'r'
             and c.relnamespace::regnamespace::text in ('profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive',
               'planner', 'notifications', 'gamification', 'billing', 'admin') loop
    execute format('delete from %I.idempotency_keys where expires_at < now()', m);
    get diagnostics n = row_count;
    total := total + n;
  end loop;
  return total;
end
$$;
revoke all on function platform.purge_idempotency_keys() from public;

select cron.schedule('idempotency-keys-purge', '45 3 * * *', 'select platform.purge_idempotency_keys()');
