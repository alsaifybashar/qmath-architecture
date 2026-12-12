'use server';

import { createSessionClient } from '@qmath/authz';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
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
    await createSessionClient(await cookies()).auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false, emailRedirectTo: `${origin}/auth/callback?next=/mfa` },
    });
  }
  redirect('/sign-in?sent=1');
}

/** Verifies a TOTP code for the session's own factor; success lifts the session to `aal2`. */
export async function verifyTotp(formData: FormData): Promise<void> {
  const factorId = String(formData.get('factorId') ?? '');
  const code = String(formData.get('code') ?? '').replace(/\s/g, '');
  if (factorId === '' || !TOTP_CODE.test(code)) redirect('/mfa?error=code');
  const { error } = await createSessionClient(await cookies()).auth.mfa.challengeAndVerify({ factorId, code });
  redirect(error === null ? HOME_PATH : '/mfa?error=code');
}
