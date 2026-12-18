-- ADR-0047: every question carries a step-by-step solution {en, sv} (Markdown with LaTeX). Optional on save; the
-- admin port refuses to publish an item whose question lacks it in either locale. Nullable, so older versions stay valid.
alter table content.questions
  add column solution jsonb check (
    solution is null or (
      jsonb_typeof(solution) = 'object'
      and content.is_bilingual(solution)
      and solution - 'en' - 'sv' = '{}'::jsonb
      and char_length(solution ->> 'en') <= 20000
      and char_length(solution ->> 'sv') <= 20000
    )
  );
