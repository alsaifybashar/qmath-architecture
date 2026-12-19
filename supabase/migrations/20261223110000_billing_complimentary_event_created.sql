-- The stripeEventCreated of the newest subscription.changed billing emitted for a grant by an admin grant or revoke.
-- Consumers apply only a newer value (ties by stripeEventId), so an admin change in the same second as an earlier event
-- for the user is emitted one second later; this column is how the next change finds that value. Null on older rows,
-- whose events carry created_at (grant) or ended_at (end). Expand-only.
alter table billing.complimentary_grants add column event_created timestamptz;
grant select (event_created) on billing.complimentary_grants to qm_billing;
