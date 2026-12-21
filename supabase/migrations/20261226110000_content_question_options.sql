-- F-08: a multiple-choice question carries its options, the same in both locales; each option is also its option ID,
-- so the answer key lists some of them. Nullable: only mc questions have options, and older versions stay valid.
alter table content.questions
  add column options jsonb check (
    options is null or (
      jsonb_typeof(options) = 'array'
      and jsonb_array_length(options) between 2 and 10
      and not jsonb_path_exists(options, '$[*] ? (@.type() != "string")')
    )
  );
