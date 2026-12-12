import { sessionAccessToken } from '@qmath/authz';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { GET as getMe } from '../../app/api/admin/v1/me/route';
import { gateFromMe, type Gate } from './gate';
import { HOME_PATH } from './sections';
import { pageSessionClient } from './session';

const FORWARDED = ['x-correlation-id', 'x-vercel-forwarded-for', 'x-real-ip', 'x-forwarded-for'];

/**
 * Asks the `GET /api/admin/v1/me` route who the caller is, without acting on the answer. It runs the `GET /api/admin/v1/me` route itself, so a page gets in on exactly the checks every
 * admin route makes (token, `aal2`, `admin.admins` row, role) and each console view is audited as `admin.me.view`.
 * Cached per request, so a layout and its page share one check.
 */
export const checkAdmin = cache(async (): Promise<Gate> => {
  const [token, incoming] = await Promise.all([pageSessionClient().then(sessionAccessToken), headers()]);
  const forward = new Headers();
  for (const name of FORWARDED) {
    const value = incoming.get(name);
    if (value !== null) forward.set(name, value);
  }
  if (token !== undefined) forward.set('authorization', `Bearer ${token}`);
  const response = await getMe(new Request('http://admin.internal/api/admin/v1/me', { headers: forward }));
  return gateFromMe(response.status, await response.json().catch(() => undefined));
});

/** The console's gate: an `aal2` admin gets through, everyone else is redirected (sign-in, TOTP or no-access). */
export async function requireAdmin() {
  const gate = await checkAdmin();
  if (gate.kind === 'redirect') redirect(gate.to);
  return gate;
}

/**
 * The TOTP pages' gate: only an admin who still needs `aal2` (`/me` answers `STEP_UP_REQUIRED`) may enrol or verify,
 * so a non-admin account cannot add a factor on the admin plane. An admin already at `aal2` goes to the console.
 */
export async function requireStepUpPending(): Promise<void> {
  const gate = await checkAdmin();
  if (gate.kind === 'admin') redirect(HOME_PATH);
  if (gate.to !== '/mfa') redirect(gate.to);
}
