-- CMS media (maintainer decision 2026-12-17): content-assets takes uploads up to 50 MB (Storage's global default, so no
-- dashboard change), and audio and video next to the existing types. The upload route signs only the types
-- AssetUploadRequest lists; the bucket is the backstop.
update storage.buckets
set file_size_limit = 52428800,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'application/pdf',
      'application/json', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'video/mp4', 'video/webm']
where id = 'content-assets';
