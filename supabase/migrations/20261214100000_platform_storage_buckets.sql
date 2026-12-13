-- Supabase Storage buckets (README §4.1, §11.5). Only static, non-personal files are public: lesson bundles
-- (content-published) and client.json (client-config), served through the CDN. Everything else is private and reached
-- only with server credentials (the Storage S3 key) or short-lived signed URLs. There is deliberately no anon or
-- authenticated policy on storage.objects, so the Storage API refuses every user-JWT read, list and write.
-- exam-artifacts keys start with {qmathUserId}/ so the exams erasure handler can delete one user's prefix.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('content-assets', 'content-assets', false, 10485760,
   array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'application/pdf', 'application/json']),
  ('content-published', 'content-published', true, 5242880,
   array['application/json', 'image/png', 'image/jpeg', 'image/webp']),
  ('exam-artifacts', 'exam-artifacts', false, 1048576, array['application/json']),
  ('gdpr-exports', 'gdpr-exports', false, 52428800, array['application/json', 'application/zip']),
  ('client-config', 'client-config', true, 65536, array['application/json'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
