-- The nightly audit-export job (README §5.11, §7) runs in the admin app as qm_admin with qm.actor = 'system', so it marks
-- the rows it copied itself. The function still refuses any caller without the system flag, and client roles stay out.
revoke all on function admin.mark_audit_exported(bigint) from public, anon, authenticated, service_role;
grant execute on function admin.mark_audit_exported(bigint) to qm_admin;
