-- Premium lesson bundles move out of the public bucket (README §5.2): content-premium is private, and the only way in
-- for a request path is a token for qm_content_premium_reader, which can read this bucket and nothing else. The
-- /content/v1/premium route uses it after the entitlement cookie check; the Storage S3 key stays off request paths.
-- anon and authenticated get no policy here, as on every other bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('content-premium', 'content-premium', false, 5242880, array['application/json'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'qm_content_premium_reader') then
    create role qm_content_premium_reader nologin noinherit;
  end if;
end $$;

-- Storage switches to the role named in the token, so it must be a member, as with anon and authenticated.
grant qm_content_premium_reader to authenticator;
grant usage on schema storage to qm_content_premium_reader;
grant select on storage.objects, storage.buckets to qm_content_premium_reader;

create policy content_premium_reader_objects on storage.objects for select to qm_content_premium_reader
  using (bucket_id = 'content-premium');
create policy content_premium_reader_bucket on storage.buckets for select to qm_content_premium_reader
  using (id = 'content-premium');
