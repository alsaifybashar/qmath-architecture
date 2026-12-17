-- ai.grading.requested carries tier free|premium (events.md §4, contracts primitives `tier`), but the generated tier
-- column copied it unchanged, so its free|paid check refused every premium request and premium grading could not be
-- parked. Map premium to the spend-pool tier that tutor.redrive_pending_ai() joins on. Expand-safe: the stored values
-- of existing rows (free or paid) are unchanged.
alter table tutor.pending_ai_grading alter column tier set expression as (
  case envelope -> 'data' ->> 'tier' when 'premium' then 'paid' else envelope -> 'data' ->> 'tier' end
);
