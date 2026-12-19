begin;
select plan(4);

select is((select file_size_limit from storage.buckets where id = 'content-assets'), 52428800::bigint,
  'content-assets takes uploads up to 50 MB');
select ok((select allowed_mime_types @> array['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'video/mp4', 'video/webm']
  from storage.buckets where id = 'content-assets'), 'content-assets takes audio and video');
select ok((select allowed_mime_types @> array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml',
  'application/pdf', 'application/json'] from storage.buckets where id = 'content-assets'),
  'content-assets still takes images, PDF and the JSON packs');
select ok(not (select public from storage.buckets where id = 'content-assets'), 'content-assets stays private');

select * from finish();
rollback;
