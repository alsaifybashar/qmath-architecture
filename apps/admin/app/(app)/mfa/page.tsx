import { redirect } from 'next/navigation';
import { requestMessages } from '../../../components/console/messages';
import { HOME_PATH } from '../../../components/console/sections';
import { pageSessionClient } from '../../../components/console/session';
import { TotpForm } from '../../../components/console/totp-form';

/**
 * TOTP is mandatory: an admin without a verified factor enrols one here, everyone else verifies a code. Success lifts
 * the session to `aal2`, which every admin route requires. Rendering only reads; enrolment is a button press.
 */
export default async function MfaPage() {
  const [{ m }, { auth }] = await Promise.all([requestMessages(), pageSessionClient()]);
  const { data: aal } = await auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === 'aal2') redirect(HOME_PATH);
  if (aal?.currentLevel !== 'aal1') redirect('/sign-in');
  const { data: factors, error } = await auth.mfa.listFactors();
  if (error !== null) throw error;
  return (
    <main>
      <h1>{m.mfaHeading}</h1>
      <TotpForm factorId={factors.totp[0]?.id} m={m} />
    </main>
  );
}
