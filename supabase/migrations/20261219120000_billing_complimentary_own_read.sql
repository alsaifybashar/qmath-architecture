-- GET /api/billing/v1/subscription answers the effective tier (effectiveTier, BIL-07b), so the student reads their own
-- grants under their claims, like their subscriptions. Writes stay with the module (system actor).
create policy complimentary_grants_own_read on billing.complimentary_grants for select to qm_billing
  using (user_id = (auth.jwt() ->> 'qm:uid'));

-- Student and system transactions share qm_billing, so the granting admin's ID is not selectable by either; the module
-- only writes it, and the admin audit log is where it is read.
revoke select on billing.complimentary_grants from qm_billing;
grant select (grant_id, user_id, tenant_id, until, revoked_at, ended_at, created_at, updated_at)
  on billing.complimentary_grants to qm_billing;
