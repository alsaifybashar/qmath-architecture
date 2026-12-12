import { sessionAccessToken } from '@qmath/authz';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { GET as getMe } from '../../app/api/admin/v1/me/route';
import { gateFromMe } from './gate';
import { pageSessionClient } from './session';

const FORWARDED = ['x-correlation-id', 'x-vercel-forwarded-for', 'x-real-ip', 'x-forwarded-for'];

/**
 * The console's gate. It runs the `GET /api/admin/v1/me` route itself, so a page gets in on exactly the checks every
 * admin route makes (token, `aal2`, `admin.admins` row, role) and each console view is audited as `admin.me.view`.
 * Cached per request, so a layout and its page share one check.
 */
export const requireAdmin = cache(async () => {
  const [token, incoming] = await Promise.all([pageSessionClient().then(sessionAccessToken), headers()]);
  const forward = new Headers();
  for (const name of FORWARDED) {
    const value = incoming.get(name);
    if (value !== null) forward.set(name, value);
  }
  if (token !== undefined) forward.set('authorization', `Bearer ${token}`);
  const response = await getMe(new Request('http://admin.internal/api/admin/v1/me', { headers: forward }));
  const gate = gateFromMe(response.status, await response.json().catch(() => undefined));
  if (gate.kind === 'redirect') redirect(gate.to);
  return gate;
});
