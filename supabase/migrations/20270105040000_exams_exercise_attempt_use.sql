-- LRN-58: the seconds and the hints that the browser measured for an exercise answer, kept with the attempt and sent in
-- `exercise.attempted`. 0 is "not measured" (an attempt from before this, or an old browser). The route clamps both.
alter table exams.exercise_attempts
  add column duration_sec integer not null default 0 check (duration_sec between 0 and 3600),
  add column hints_used integer not null default 0 check (hints_used between 0 and 3);
