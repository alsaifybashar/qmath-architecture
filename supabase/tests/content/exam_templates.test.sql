begin;
select plan(11);

grant usage on schema extensions to qm_content, qm_exams, authenticated;

select has_table('content', 'exam_templates', 'exam templates have their own table');
select col_is_pk('content', 'exam_templates', array['template_id', 'version'], 'one row per template version');
select ok((select relrowsecurity from pg_class where oid = 'content.exam_templates'::regclass), 'exam templates have RLS');

insert into content.courses (id, slug, created_by) values ('01JTESTEXTMPC0VRSE00000000', 'exam-templates', '01JTESTADM1N0000000000000A');
insert into content.items (id, course_id, item_type, created_by)
  values ('01JTESTEXTMP0000000000000A', '01JTESTEXTMPC0VRSE00000000', 'examTemplate', '01JTESTADM1N0000000000000A');

set local role qm_content;
select lives_ok($$insert into content.exam_templates (template_id, version, course_id, title, duration_sec, question_count, selection, pass_ratio, author_id)
  values ('01JTESTEXTMP0000000000000A', 1, '01JTESTEXTMPC0VRSE00000000', '{"en": "Exam", "sv": "Tenta"}', 3600, 10, '{"types": ["tf"]}', 0.6,
          '01JTESTADM1N0000000000000A')$$,
  'the content module adds a version');
select throws_ok($$update content.exam_templates set pass_ratio = 0.5 where template_id = '01JTESTEXTMP0000000000000A'$$,
  '42501', null, 'and cannot rewrite one');
select throws_ok($$insert into content.exam_templates (template_id, version, course_id, title, duration_sec, question_count, pass_ratio, author_id)
  values ('01JTESTEXTMP0000000000000A', 2, '01JTESTEXTMPC0VRSE00000000', '{"en": "Exam", "sv": "Tenta"}', 3600, 10, 0, '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'a pass ratio is above 0 (ADR-0045)');
select throws_ok($$insert into content.exam_templates (template_id, version, course_id, title, duration_sec, question_count, pass_ratio, author_id)
  values ('01JTESTEXTMP0000000000000A', 2, '01JTESTEXTMPC0VRSE00000000', '{"en": "Exam"}', 3600, 10, 0.5, '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'the title needs both locales');
select throws_ok($$insert into content.exam_templates (template_id, version, course_id, title, duration_sec, question_count, pass_ratio, author_id)
  values ('01JTESTEXTMP000000000000ZZ', 1, '01JTESTEXTMPC0VRSE00000000', '{"en": "Exam", "sv": "Tenta"}', 3600, 10, 0.5, '01JTESTADM1N0000000000000A')$$,
  '23503', null, 'a template belongs to an item');
select throws_ok($$insert into content.exam_templates (template_id, version, course_id, title, duration_sec, question_count, pass_ratio, author_id)
  values ('01JTESTEXTMP0000000000000A', 2, '01JTESTEXTMPC0VRSE00000000', '{"en": "Exam", "sv": "Tenta"}', 14401, 10, 0.5, '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'a template lasts at most 4 h, the exams.templates limit');
reset role;

set local role qm_exams;
select throws_ok($$select * from content.exam_templates$$, '42501', null, 'exams cannot read content templates');
reset role;

set local role authenticated;
select throws_ok($$select * from content.exam_templates$$, '42501', null, 'a student cannot read content templates');
reset role;

select * from finish();
rollback;
