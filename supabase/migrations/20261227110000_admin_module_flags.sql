-- The student shell hides a module whose `module.<name>` flag is off (README §4.5). PUT /v1/flags only changes flags that
-- exist, so the two modules the free launch switches off get theirs here. On, as before: turning them off is an admin action.
insert into admin.flags (flag_id, key, enabled, description) values
  ('01KD9XWR00M0DV1EFTVT0R0000', 'module.tutor', true, 'Shows the AI tutor to students'),
  ('01KD9XWR00M0DV1EFB111NG000', 'module.billing', true, 'Shows pricing and billing to students')
on conflict (key) do nothing;
