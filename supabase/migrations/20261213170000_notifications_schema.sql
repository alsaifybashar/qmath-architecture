-- Notifications module schema (README §5.8, api.md §4.8). Retention (README §11.5): in-app notifications 90 days;
-- preferences for the account's lifetime; erasure deletes a user's rows and keeps only the suppression hash (README
-- §11.4). The nightly purge is the backstop for tombstoned users. Queues notifications_events and its DLQ already exist
-- (platform events migration); Resend bounce and complaint webhooks go to notifications_feedback (events.md §3).
select platform.enable_events('notifications');

create or replace function notifications.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

create table notifications.inbox (
  notification_id text primary key check (notification_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  kind text not null check (kind in ('reminders', 'digest', 'achievements', 'examResults', 'billing', 'product')),
  title jsonb not null check (coalesce(jsonb_typeof(title -> 'en') = 'string' and jsonb_typeof(title -> 'sv') = 'string', false)),
  body jsonb not null check (coalesce(jsonb_typeof(body -> 'en') = 'string' and jsonb_typeof(body -> 'sv') = 'string', false)),
  link text check (link ~ '^/[^/]'),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '90 days',
  check (expires_at <= created_at + interval '90 days')
);
create index inbox_user_newest on notifications.inbox (user_id, created_at desc, notification_id desc);
create index inbox_unread on notifications.inbox (user_id) where read_at is null;
create index inbox_expiry on notifications.inbox (expires_at);

-- Whether each kind may be sent outside the inbox. marketing_consent is the module's copy of the profile consent
-- (user.consent.changed); product email needs both it and `product`. marketing_consent_at is the source event's time:
-- the consumer applies an event only if it is newer, so a late grant never overrides a withdrawal.
create table notifications.preferences (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  reminders boolean not null default true,
  digest boolean not null default true,
  achievements boolean not null default true,
  exam_results boolean not null default true,
  billing boolean not null default true,
  product boolean not null default false,
  marketing_consent boolean not null default false,
  marketing_consent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- SHA-256 of the normalised address, never the address. Messages on notifications_feedback carry the same hash, never
-- the address: {resendEventId, addressSha256, reason}. Not tied to a user, so it outlives erasure.
create table notifications.suppressions (
  suppression_id text primary key check (suppression_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  address_sha256 bytea not null unique check (length(address_sha256) = 32),
  reason text not null check (reason in ('bounce', 'complaint')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A student transaction may only mark its inbox read and set the delivery switches. The consent copy comes from the
-- profile module's event (system actor) only, so PUT /preferences cannot grant it.
create or replace function notifications.guard_student_writes()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  changed text[];
begin
  if current_setting('qm.actor', true) = 'system' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if (to_jsonb(new) ->> 'marketing_consent')::boolean or to_jsonb(new) ->> 'marketing_consent_at' is not null then
      raise exception 'notifications: marketing consent comes from the profile module' using errcode = '42501';
    end if;
    return new;
  end if;
  select coalesce(array_agg(n.key), '{}') into changed
  from jsonb_each(to_jsonb(new)) n where n.value is distinct from to_jsonb(old) -> n.key;
  if not changed <@ (case tg_table_name
       when 'inbox' then array['read_at', 'updated_at']
       else array['reminders', 'digest', 'achievements', 'exam_results', 'billing', 'product', 'updated_at'] end) then
    raise exception 'notifications: a student may not change %', changed using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger inbox_student_writes before update on notifications.inbox
  for each row execute function notifications.guard_student_writes();
create trigger preferences_student_writes before insert or update on notifications.preferences
  for each row execute function notifications.guard_student_writes();

do $$
declare
  t text;
begin
  foreach t in array array['inbox', 'preferences', 'suppressions'] loop
    execute format('alter table notifications.%I enable row level security', t);
    execute format('create trigger %1$s_updated_at before update on notifications.%1$I for each row execute function notifications.set_updated_at()', t);
    -- Consumers, the dispatcher, the webhook and the unsubscribe route (no student session) run as the system actor.
    execute format($p$create policy %1$s_system on notifications.%1$I for all to qm_notifications
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$, t);
  end loop;
  -- A student reads and marks their own inbox, and reads and sets their own preferences. Suppressions are system only.
  foreach t in array array['inbox', 'preferences'] loop
    execute format($p$create policy %1$s_own_read on notifications.%1$I for select to qm_notifications
      using (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
    execute format($p$create policy %1$s_own_update on notifications.%1$I for update to qm_notifications
      using (user_id = (auth.jwt() ->> 'qm:uid')) with check (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
  create policy preferences_own_insert on notifications.preferences for insert to qm_notifications
    with check (user_id = (auth.jwt() ->> 'qm:uid'));
end
$$;

select pgmq.create('notifications_feedback');
select pgmq.create('notifications_feedback_dlq');
grant select, insert, update, delete on pgmq.q_notifications_feedback to qm_notifications;
grant insert, select (msg_id) on pgmq.a_notifications_feedback to qm_notifications;
grant insert, select (msg_id) on pgmq.q_notifications_feedback_dlq to qm_notifications;

create or replace function notifications.purge_retention()
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  delete from notifications.inbox where expires_at < now();
  -- Backstop for erasure (events.md §6): anything left for a tombstoned user. Suppressions stay (README §11.4).
  delete from notifications.inbox i using notifications.tombstones t where i.user_id = t.user_id;
  delete from notifications.preferences p using notifications.tombstones t where p.user_id = t.user_id;
end
$$;
revoke all on function notifications.purge_retention() from public, anon, authenticated, service_role, qm_notifications;

select cron.schedule('notifications-retention', '45 4 * * *', 'select notifications.purge_retention()');
