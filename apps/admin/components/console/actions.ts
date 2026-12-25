'use server';

import { createSessionClient, sendAuthLink } from '@qmath/authz';
import { logJson } from '@qmath/server/next';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireStepUpPending } from './require-admin';
import { HOME_PATH } from './sections';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOTP_CODE = /^\d{6}$/;

/**
 * Sends a sign-in link to an existing account only (`shouldCreateUser: false`: admins are invited). The answer is the
 * same whether or not the address exists, so the form does not reveal who is an admin.
 */
export async function requestSignInLink(formData: FormData): Promise<void> {
  const email = String(formData.get('email') ?? '').trim();
  // Next accepts a Server Action only when Origin matches the host, so this is the admin app's own origin.
  const origin = (await headers()).get('origin');
  if (EMAIL.test(email) && origin !== null) {
    const { error } = await sendAuthLink(await cookies(), (auth) =>
      auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: `${origin}/auth/callback?next=/mfa` } }),
    );
    if (error !== null) logJson({ level: 'warn', msg: 'admin sign-in link not sent', code: error.code ?? 'unknown' });
  }
  redirect('/sign-in?sent=1');
}

export interface TotpState {
  factorId?: string;
  /** Set only right after enrolment: the QR code and key are shown once and never stored. */
  enrolment?: { qrCode: string; secret: string };
}

/** Starts TOTP enrolment on a button press, not on page render, so a reload cannot replace a factor already scanned. */
export async function enrolTotp(): Promise<TotpState> {
  // Server Actions can be called directly, so each one repeats the page's check.
  await requireStepUpPending();
  const { auth } = createSessionClient(await cookies());
  const { data: factors, error: listError } = await auth.mfa.listFactors();
  if (listError !== null) throw listError;
  // A factor left unverified by an earlier attempt would block a new one: replace it.
  for (const stale of factors.all.filter((f) => f.factor_type === 'totp' && f.status === 'unverified')) {
    await auth.mfa.unenroll({ factorId: stale.id });
  }
  const { data, error } = await auth.mfa.enroll({ factorType: 'totp' });
  if (error !== null) throw error;
  return { factorId: data.id, enrolment: { qrCode: data.totp.qr_code, secret: data.totp.secret } };
}

/** Verifies a code for the session's own factor; success lifts the session to `aal2`. A wrong code keeps the QR code. */
export async function verifyTotp(_previous: { rejected: boolean }, formData: FormData): Promise<{ rejected: boolean }> {
  await requireStepUpPending();
  const factorId = String(formData.get('factorId') ?? '');
  const code = String(formData.get('code') ?? '').replace(/\s/g, '');
  if (factorId === '' || !TOTP_CODE.test(code)) return { rejected: true };
  const { error } = await createSessionClient(await cookies()).auth.mfa.challengeAndVerify({ factorId, code });
  if (error !== null) return { rejected: true };
  redirect(HOME_PATH);
}
