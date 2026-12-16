'use server';

import { createSessionClient } from '@qmath/authz';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { POST as approveRoute } from '../../app/api/admin/v1/gdpr/requests/[requestId]/approve/route';
import { POST as cancelRoute } from '../../app/api/admin/v1/gdpr/requests/[requestId]/cancel/route';
import { POST as redriveRoute } from '../../app/api/admin/v1/gdpr/requests/[requestId]/redrive/route';
import { DELETE as eraseRoute } from '../../app/api/admin/v1/users/[userId]/route';
import { POST as exportRoute } from '../../app/api/admin/v1/users/[userId]/exports/route';
import { callAdmin, requireSection } from '../ops/admin-call';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const TOTP_CODE = /^\d{6}$/;

type Handler = (request: Request, args: { params: Promise<Record<string, string>> }) => Promise<Response>;

/** Per action: the route, its path, whether it targets a user or a request, and whether it needs a fresh TOTP. */
const ACTIONS: Record<string, { handler: Handler; path: (id: string) => string; param: 'userId' | 'requestId'; stepUp: boolean; method: string }> = {
  erase: { handler: eraseRoute as Handler, path: (id) => `/users/${id}`, param: 'userId', stepUp: true, method: 'DELETE' },
  export: { handler: exportRoute as Handler, path: (id) => `/users/${id}/exports`, param: 'userId', stepUp: true, method: 'POST' },
  approve: { handler: approveRoute as Handler, path: (id) => `/gdpr/requests/${id}/approve`, param: 'requestId', stepUp: true, method: 'POST' },
  cancel: { handler: cancelRoute as Handler, path: (id) => `/gdpr/requests/${id}/cancel`, param: 'requestId', stepUp: true, method: 'POST' },
  redrive: { handler: redriveRoute as Handler, path: (id) => `/gdpr/requests/${id}/redrive`, param: 'requestId', stepUp: false, method: 'POST' },
};

/**
 * Step-up: verifies a current code for the session's own verified TOTP factor. Success re-stamps the session's `totp`
 * authentication time and stores the refreshed token in the cookies, so the route call that follows passes its
 * 10-minute step-up check.
 */
async function stepUp(code: string): Promise<boolean> {
  if (!TOTP_CODE.test(code)) return false;
  const { auth } = createSessionClient(await cookies());
  const { data, error } = await auth.mfa.listFactors();
  const factorId = error === null ? data.totp[0]?.id : undefined;
  if (factorId === undefined) return false;
  return (await auth.mfa.challengeAndVerify({ factorId, code })).error === null;
}

/**
 * One form handler for the GDPR console. Server Actions can be called directly, so it checks the section first; the
 * route then checks the role, step-up, the two-person rule and the body again, and writes the audit rows.
 */
export async function gdprAction(formData: FormData): Promise<void> {
  await requireSection('gdpr');
  const name = String(formData.get('action') ?? '');
  const id = String(formData.get('id') ?? '');
  const action = Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : undefined;
  if (action === undefined) redirect('/gdpr');
  if (!ULID.test(id)) redirect('/gdpr?error=VALIDATION_FAILED');
  if (action.stepUp && !(await stepUp(String(formData.get('code') ?? '').replace(/\s/g, '')))) redirect('/gdpr?error=CODE_REJECTED');
  const reason = String(formData.get('reason') ?? '').trim();
  const r = await callAdmin(
    action.handler,
    action.path(id),
    { method: action.method, ...(name === 'erase' ? { body: { reason } } : {}) },
    { params: Promise.resolve({ [action.param]: id }) },
  );
  const ref = r.correlationId === undefined ? '' : `&ref=${encodeURIComponent(r.correlationId)}`;
  redirect(`/gdpr?${r.ok ? `done=${name}` : `error=${encodeURIComponent(r.code)}`}${ref}`);
}
