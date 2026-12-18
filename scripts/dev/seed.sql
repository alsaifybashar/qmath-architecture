-- Synthetic local data for `pnpm dev:setup`. Never real names, emails or user content.
-- psql variables: admin_uid (the local admin's qm:uid), admin_email.
-- One course with two approved lessons and two exercises, queued for the content publisher like a CMS publish, so the
-- running web app publishes them through the real path. Idempotent: fixed IDs, `on conflict do nothing`.
\set ON_ERROR_STOP on
begin;

insert into admin.admins (admin_id, user_id, roles)
values (admin.new_ulid(), :'admin_uid', array['admin-super', 'cms-editor', 'cms-reviewer'])
on conflict (user_id) do nothing;

-- The reviewer must differ from the author; this ID belongs to no account.
\set reviewer '01JDEVSEEDREV1EWER00000000'
\set course '01JDEVSEEDC0VRSE0000000000'

insert into content.courses (id, slug, title, description, created_by)
values (:'course', 'local-demo-calculus',
        '{"en": "Demo calculus (local)", "sv": "Demokurs i analys (lokal)"}',
        '{"en": "Synthetic course for local development.", "sv": "Syntetisk kurs för lokal utveckling."}',
        :'admin_uid')
on conflict (id) do nothing;

insert into content.items (id, course_id, item_type, position, title, created_by) values
  ('01JDEVSEED1ESS0N1000000000', :'course', 'lesson', 1, '{"en": "Limits", "sv": "Gränsvärden"}', :'admin_uid'),
  ('01JDEVSEED1ESS0N2000000000', :'course', 'lesson', 2, '{"en": "Derivatives", "sv": "Derivator"}', :'admin_uid'),
  ('01JDEVSEEDEXERC1SE10000000', :'course', 'exercise', 1, null, :'admin_uid'),
  ('01JDEVSEEDEXERC1SE20000000', :'course', 'exercise', 2, null, :'admin_uid')
on conflict (id) do nothing;

insert into content.item_versions (item_id, version, locale, status, body, author_id, reviewer_id, reviewed_at)
select v.item_id, v.version, v.locale, 'approved', v.body::jsonb, :'admin_uid', :'reviewer', now()
from (values
  ('01JDEVSEED1ESS0N1000000000', 1, 'en', '{"title": "Limits", "chapter": {"id": "ch1", "title": "Basics"}, "markdown": "A limit describes what $f(x)$ approaches as $x$ approaches $a$.\n\n$$\\lim_{x \\to 2} (3x + 1) = 7$$"}'),
  ('01JDEVSEED1ESS0N1000000000', 2, 'sv', '{"title": "Gränsvärden", "chapter": {"id": "ch1", "title": "Grunder"}, "markdown": "Ett gränsvärde beskriver vad $f(x)$ närmar sig när $x$ går mot $a$.\n\n$$\\lim_{x \\to 2} (3x + 1) = 7$$"}'),
  ('01JDEVSEED1ESS0N2000000000', 1, 'en', '{"title": "Derivatives", "chapter": {"id": "ch1", "title": "Basics"}, "markdown": "The derivative of $x^2$ is $2x$."}'),
  ('01JDEVSEED1ESS0N2000000000', 2, 'sv', '{"title": "Derivator", "chapter": {"id": "ch1", "title": "Grunder"}, "markdown": "Derivatan av $x^2$ är $2x$."}'),
  ('01JDEVSEEDEXERC1SE10000000', 1, 'en', '{"lessonId": "01JDEVSEED1ESS0N1000000000", "type": "numeric", "stem": "Compute $\\lim_{x \\to 2} (3x + 1)$.", "answerKey": 7, "maxScore": 1}'),
  ('01JDEVSEEDEXERC1SE10000000', 2, 'sv', '{"lessonId": "01JDEVSEED1ESS0N1000000000", "type": "numeric", "stem": "Beräkna $\\lim_{x \\to 2} (3x + 1)$.", "answerKey": 7, "maxScore": 1}'),
  ('01JDEVSEEDEXERC1SE20000000', 1, 'en', '{"lessonId": "01JDEVSEED1ESS0N1000000000", "type": "mc", "stem": "Is $\\lim_{x \\to 0} x = 0$?", "options": ["Yes", "No"], "answerKey": 0, "maxScore": 1}'),
  ('01JDEVSEEDEXERC1SE20000000', 2, 'sv', '{"lessonId": "01JDEVSEED1ESS0N1000000000", "type": "mc", "stem": "Är $\\lim_{x \\to 0} x = 0$?", "options": ["Ja", "Nej"], "answerKey": 0, "maxScore": 1}')
) as v(item_id, version, locale, body)
on conflict do nothing;

-- One job per item version (one locale each), never twice for a version. The CMS queues one job per item at a time; the
-- seed queues both locales at once, which is safe because publishing supersedes only the same locale.
with jobs as (
  insert into content.publish_jobs (id, item_id, version, requested_by)
  select admin.new_ulid(), v.item_id, v.version, :'admin_uid'
  from content.item_versions v
  where v.item_id like '01JDEVSEED%' and v.status = 'approved'
    and not exists (select 1 from content.publish_jobs j where j.item_id = v.item_id and j.version = v.version)
  returning id
)
select count(*) as queued_publish_jobs from jobs, pgmq.send('content_publish', jsonb_build_object('jobId', jobs.id));

commit;
