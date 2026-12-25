-- ADR-0054: reviewer = author is stored only as a marked self-approval, and the mark means nothing else.
begin;
select plan(11);
grant usage on schema extensions to qm_content, qm_tutor;

select has_column('content', 'item_versions', 'self_approved', 'item_versions.self_approved exists');
select col_not_null('content', 'item_versions', 'self_approved', 'self_approved is not null');
select ok((select relrowsecurity from pg_class where oid = 'content.item_versions'::regclass), 'item_versions keeps RLS');

insert into content.items (id, item_type, created_by) values ('01J7E57D0000000000000000S0', 'lesson', '01J7E57E0000000000000000A0');

set local role qm_content;
insert into content.item_versions (item_id, version, locale, status, author_id)
values ('01J7E57D0000000000000000S0', 1, 'en', 'review', '01J7E57E0000000000000000A0'),
       ('01J7E57D0000000000000000S0', 2, 'en', 'review', '01J7E57E0000000000000000A0');

select throws_ok(
  $$update content.item_versions set status = 'approved', reviewer_id = author_id where version = 1$$,
  '23514', null, 'the author cannot approve without the mark (what the previous app version writes)'
);
select throws_ok(
  $$update content.item_versions set status = 'approved', reviewer_id = '01J7E57E0000000000000000B0', self_approved = true where version = 1$$,
  '23514', null, 'another reviewer cannot be marked as a self-approval'
);
select throws_ok(
  $$update content.item_versions set self_approved = true where version = 1$$,
  '23514', null, 'a version without a reviewer cannot carry the mark'
);
select lives_ok(
  $$update content.item_versions set status = 'approved', reviewer_id = author_id, self_approved = true where version = 1$$,
  'a marked self-approval is stored'
);
select throws_ok(
  $$update content.item_versions set status = 'draft', reviewer_id = null where version = 1$$,
  '23514', null, 'going back to draft must clear the mark'
);
select lives_ok(
  $$update content.item_versions set status = 'draft', reviewer_id = null, self_approved = false where version = 1$$,
  'going back to draft with the mark cleared works'
);
select lives_ok(
  $$update content.item_versions set status = 'approved', reviewer_id = '01J7E57E0000000000000000B0' where version = 2$$,
  'a second person approves as before, without naming the column'
);
reset role;

set local role qm_tutor;
select throws_ok('select self_approved from content.item_versions', '42501', null, 'another module role cannot read item_versions');
reset role;

select * from finish();
rollback;
