import { requestMessages } from '../../../components/console/messages';
import { requireStepUpPending } from '../../../components/console/require-admin';
import { pageSessionClient } from '../../../components/console/session';
import { TotpForm } from '../../../components/console/totp-form';

/**
 * TOTP is mandatory: an admin without a verified factor enrols one here, everyone else verifies a code. Success lifts
 * the session to `aal2`, which every admin route requires. Only admins (per `/me`) get here; rendering only reads,
 * and enrolment is a button press.
 */
export default async function MfaPage() {
  await requireStepUpPending();
  const [{ m }, { auth }] = await Promise.all([requestMessages(), pageSessionClient()]);
  const { data: factors, error } = await auth.mfa.listFactors();
  if (error !== null) throw error;
  return (
    <main className="qa-page">
      <h1>{m.mfaHeading}</h1>
      <TotpForm factorId={factors.totp[0]?.id} m={m} />
    </main>
  );
}
