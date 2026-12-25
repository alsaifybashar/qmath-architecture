-- Synthetic local data for `pnpm dev:setup`. Never real names, emails or user content.
-- psql variables: admin_uid (the local admin's qm:uid), admin_email.
-- One course with two approved lessons and two exercises on each, queued for the content publisher like a CMS publish, so the
-- running web app publishes them through the real path. Idempotent: fixed IDs, `on conflict do nothing`.
-- Each exercise is its own question (ADR-0049) with an answer key and a solution in both locales (ADR-0047).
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

-- Topics: limits for the first lesson and its exercises, derivatives for the second. The CMS requires a topic on an
-- exercise (ADR-0049); adaptive records mastery per topic.
\set limits '01JDEVSEEDT0P1C10000000000'
\set derivatives '01JDEVSEEDT0P1C20000000000'
insert into content.topics (id, course_id, title, created_by) values
  (:'limits', :'course', '{"en": "Limits", "sv": "Gränsvärden"}', :'admin_uid'),
  (:'derivatives', :'course', '{"en": "Derivatives", "sv": "Derivator"}', :'admin_uid')
on conflict (id) do nothing;
insert into content.items (id, course_id, item_type, question_id, position, title, topic_ids, created_by) values
  ('01JDEVSEED1ESS0N1000000000', :'course', 'lesson', null, 1, '{"en": "Limits", "sv": "Gränsvärden"}', array[:'limits'], :'admin_uid'),
  ('01JDEVSEED1ESS0N2000000000', :'course', 'lesson', null, 2, '{"en": "Derivatives", "sv": "Derivator"}', array[:'derivatives'], :'admin_uid'),
  ('01JDEVSEEDEXERC1SE10000000', :'course', 'exercise', '01JDEVSEEDEXERC1SE10000000', 1, null, array[:'limits'], :'admin_uid'),
  ('01JDEVSEEDEXERC1SE20000000', :'course', 'exercise', '01JDEVSEEDEXERC1SE20000000', 2, null, array[:'limits'], :'admin_uid'),
  ('01JDEVSEEDEXERC1SE30000000', :'course', 'exercise', '01JDEVSEEDEXERC1SE30000000', 1, null, array[:'derivatives'], :'admin_uid'),
  ('01JDEVSEEDEXERC1SE40000000', :'course', 'exercise', '01JDEVSEEDEXERC1SE40000000', 2, null, array[:'derivatives'], :'admin_uid')
on conflict (id) do nothing;

-- mc options are the same in both locales: the answer key is one list of option IDs for every locale.
insert into content.questions (question_id, version, type, stem, answer_key, solution, options, author_id) values
  ('01JDEVSEEDEXERC1SE10000000', 1, 'numeric',
   '{"en": "Compute $\\lim_{x \\to 2} (3x + 1)$.", "sv": "Beräkna $\\lim_{x \\to 2} (3x + 1)$."}', '7',
   '{"en": "$3x + 1$ is continuous, so substitute $x = 2$: $3 \\cdot 2 + 1 = 7$.", "sv": "$3x + 1$ är kontinuerlig, så sätt in $x = 2$: $3 \\cdot 2 + 1 = 7$."}',
   null, :'admin_uid'),
  ('01JDEVSEEDEXERC1SE20000000', 1, 'mc',
   '{"en": "What is $\\lim_{x \\to 0} x$?", "sv": "Vad är $\\lim_{x \\to 0} x$?"}', '["0"]',
   '{"en": "$x$ is continuous, so the limit is its value at $0$, which is $0$.", "sv": "$x$ är kontinuerlig, så gränsvärdet är värdet i $0$, alltså $0$."}',
   '["0", "1", "2"]', :'admin_uid'),
  ('01JDEVSEEDEXERC1SE30000000', 1, 'tf',
   '{"en": "True or false: the derivative of $x^2$ is $x$.", "sv": "Sant eller falskt: derivatan av $x^2$ är $x$."}', 'false',
   '{"en": "False. The power rule gives $2x$.", "sv": "Falskt. Potensregeln ger $2x$."}',
   null, :'admin_uid'),
  ('01JDEVSEEDEXERC1SE40000000', 1, 'symbolic',
   '{"en": "Differentiate $x^2 + 1$. Write for example `3*x^2`.", "sv": "Derivera $x^2 + 1$. Skriv till exempel `3*x^2`."}', '"2*x"',
   '{"en": "The constant disappears, so the derivative is $2x$.", "sv": "Konstanten försvinner, så derivatan är $2x$."}',
   null, :'admin_uid')
on conflict do nothing;

insert into content.item_versions (item_id, version, locale, status, body, author_id, reviewer_id, reviewed_at)
select v.item_id, v.version, v.locale, 'approved', v.body::jsonb, :'admin_uid', :'reviewer', now()
from (values
  ('01JDEVSEED1ESS0N1000000000', 1, 'en', '{"title": "Limits", "chapter": {"id": "ch1", "title": "Basics"}, "markdown": "A limit describes what $f(x)$ approaches as $x$ approaches $a$.\n\n$$\\lim_{x \\to 2} (3x + 1) = 7$$"}'),
  ('01JDEVSEED1ESS0N1000000000', 2, 'sv', '{"title": "Gränsvärden", "chapter": {"id": "ch1", "title": "Grunder"}, "markdown": "Ett gränsvärde beskriver vad $f(x)$ närmar sig när $x$ går mot $a$.\n\n$$\\lim_{x \\to 2} (3x + 1) = 7$$"}'),
  ('01JDEVSEED1ESS0N2000000000', 1, 'en', '{"title": "Derivatives", "chapter": {"id": "ch1", "title": "Basics"}, "markdown": "The derivative of $x^2$ is $2x$."}'),
  ('01JDEVSEED1ESS0N2000000000', 2, 'sv', '{"title": "Derivator", "chapter": {"id": "ch1", "title": "Grunder"}, "markdown": "Derivatan av $x^2$ är $2x$."}'),
  -- An exercise version holds both locales at its question's version, shaped like the CMS writes it (content/admin).
  ('01JDEVSEEDEXERC1SE10000000', 1, 'en', '{"lessonId": "01JDEVSEED1ESS0N1000000000", "type": "numeric", "markdown": "Compute $\\lim_{x \\to 2} (3x + 1)$.", "stem": "Compute $\\lim_{x \\to 2} (3x + 1)$."}'),
  ('01JDEVSEEDEXERC1SE10000000', 1, 'sv', '{"lessonId": "01JDEVSEED1ESS0N1000000000", "type": "numeric", "markdown": "Beräkna $\\lim_{x \\to 2} (3x + 1)$.", "stem": "Beräkna $\\lim_{x \\to 2} (3x + 1)$."}'),
  ('01JDEVSEEDEXERC1SE20000000', 1, 'en', '{"lessonId": "01JDEVSEED1ESS0N1000000000", "type": "mc", "markdown": "What is $\\lim_{x \\to 0} x$?", "stem": "What is $\\lim_{x \\to 0} x$?", "options": ["0", "1", "2"]}'),
  ('01JDEVSEEDEXERC1SE20000000', 1, 'sv', '{"lessonId": "01JDEVSEED1ESS0N1000000000", "type": "mc", "markdown": "Vad är $\\lim_{x \\to 0} x$?", "stem": "Vad är $\\lim_{x \\to 0} x$?", "options": ["0", "1", "2"]}'),
  ('01JDEVSEEDEXERC1SE30000000', 1, 'en', '{"lessonId": "01JDEVSEED1ESS0N2000000000", "type": "tf", "markdown": "True or false: the derivative of $x^2$ is $x$.", "stem": "True or false: the derivative of $x^2$ is $x$."}'),
  ('01JDEVSEEDEXERC1SE30000000', 1, 'sv', '{"lessonId": "01JDEVSEED1ESS0N2000000000", "type": "tf", "markdown": "Sant eller falskt: derivatan av $x^2$ är $x$.", "stem": "Sant eller falskt: derivatan av $x^2$ är $x$."}'),
  ('01JDEVSEEDEXERC1SE40000000', 1, 'en', '{"lessonId": "01JDEVSEED1ESS0N2000000000", "type": "symbolic", "markdown": "Differentiate $x^2 + 1$. Write for example `3*x^2`.", "stem": "Differentiate $x^2 + 1$. Write for example `3*x^2`."}'),
  ('01JDEVSEEDEXERC1SE40000000', 1, 'sv', '{"lessonId": "01JDEVSEED1ESS0N2000000000", "type": "symbolic", "markdown": "Derivera $x^2 + 1$. Skriv till exempel `3*x^2`.", "stem": "Derivera $x^2 + 1$. Skriv till exempel `3*x^2`."}')
) as v(item_id, version, locale, body)
on conflict do nothing;

-- One job per item version (a lesson version has one locale, an exercise version both), never twice for a version. The
-- CMS queues one job per item at a time; the seed queues every version at once, which is safe because publishing
-- supersedes only the same locale.
with jobs as (
  insert into content.publish_jobs (id, item_id, version, requested_by)
  select admin.new_ulid(), v.item_id, v.version, :'admin_uid'
  from (select distinct item_id, version from content.item_versions where item_id like '01JDEVSEED%' and status = 'approved') v
  where not exists (select 1 from content.publish_jobs j where j.item_id = v.item_id and j.version = v.version)
  returning id
)
select count(*) as queued_publish_jobs from jobs, pgmq.send('content_publish', jsonb_build_object('jobId', jobs.id));

commit;
