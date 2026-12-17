-- Profile's recipient lookup for the notifications email sender (README §5.1, §5.8): the verified address and the
-- profile locale of one qmathUserId. Called only by the module's system actor, through profile's exported interface.
-- No row: the student is erased, has no auth user or has no verified address.
create or replace function profile.recipient(p_user_id text)
returns table (email text, locale text)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
begin
  if current_setting('qm.actor', true) is distinct from 'system' then
    raise exception 'recipient: system actor only' using errcode = '42501';
  end if;
  return query
    select a.email::text, coalesce(u.locale, 'sv')
      from profile.identity_map m
      join auth.users a on a.id = m.auth_user_id
      -- profile.users is created on first use, so a new student may have none yet; the column default is sv.
      left join profile.users u on u.user_id = m.user_id
     where m.user_id = p_user_id
       and a.email is not null and a.email_confirmed_at is not null
       and not exists (select 1 from profile.erased e where e.user_id = p_user_id);
end
$$;
revoke all on function profile.recipient(text) from public, anon, authenticated, service_role;
grant execute on function profile.recipient(text) to qm_profile;
