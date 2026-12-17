-- GET /api/billing/v1/subscription answers the effective tier (effectiveTier, BIL-07b), so the student reads their own
-- grants under their claims, like their subscriptions. Writes stay with the module (system actor).
create policy complimentary_grants_own_read on billing.complimentary_grants for select to qm_billing
  using (user_id = (auth.jwt() ->> 'qm:uid'));
