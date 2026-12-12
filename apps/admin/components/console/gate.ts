import { ADMIN_GROUPS, type AdminGroup } from '@qmath/authz';

export type Gate = { kind: 'admin'; adminId: string; groups: AdminGroup[] } | { kind: 'redirect'; to: string };

const isAdminGroup = (v: unknown): v is AdminGroup => (ADMIN_GROUPS as readonly unknown[]).includes(v);

/**
 * Maps the answer of `GET /api/admin/v1/me` to where the console sends the browser: no session → sign-in, a session
 * below `aal2` → TOTP, no `admin.admins` row or role → no-access. Anything else (audit or database down) throws, so the
 * console shows its error state instead of letting anyone in.
 */
export function gateFromMe(status: number, body: unknown): Gate {
  const b = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  if (status === 200 && typeof b['adminId'] === 'string' && Array.isArray(b['groups'])) {
    return { kind: 'admin', adminId: b['adminId'], groups: b['groups'].filter(isAdminGroup) };
  }
  if (status === 401) return { kind: 'redirect', to: b['code'] === 'STEP_UP_REQUIRED' ? '/mfa' : '/sign-in' };
  if (status === 403) return { kind: 'redirect', to: '/no-access' };
  throw new Error(`admin identity check failed with status ${status}`);
}
