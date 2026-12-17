begin;
select plan(3);

select has_column('tutor', 'reservations', 'kind', 'reservations record what they pay for');
select col_default_is('tutor', 'reservations', 'kind', 'question'::text, 'existing rows and reserve_spend default to question');
select throws_ok($$insert into tutor.reservations (reservation_id, user_id, month, tier, amount_micros, kind)
  values ('01J7TV0R00000000000000000A', '01J7TV0S00000000000000000A', date_trunc('month', now()), 'free', 1, 'stream')$$,
  '23514', null, 'only question or grading');

select * from finish();
rollback;
