import { redirect } from 'next/navigation';
import { verifyTotp } from '../../../components/console/actions';
import { requestMessages } from '../../../components/console/messages';
import { HOME_PATH } from '../../../components/console/sections';
import { pageSessionClient } from '../../../components/console/session';

/**
 * TOTP is mandatory: an admin without a verified factor enrols one here, everyone else verifies a code. Success lifts
 * the session to `aal2`, which every admin route requires.
 */
export default async function MfaPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const [{ error }, { m }, { auth }] = await Promise.all([searchParams, requestMessages(), pageSessionClient()]);
  const { data: aal } = await auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === 'aal2') redirect(HOME_PATH);
  if (aal?.currentLevel !== 'aal1') redirect('/sign-in');

  const { data: factors, error: listError } = await auth.mfa.listFactors();
  if (listError !== null) throw listError;
  let factorId = factors.totp[0]?.id;
  let enrolment: { qrCode: string; secret: string } | undefined;
  if (factorId === undefined) {
    // A factor left unverified by an earlier visit would block a new one: replace it.
    for (const stale of factors.all.filter((f) => f.factor_type === 'totp' && f.status === 'unverified')) {
      await auth.mfa.unenroll({ factorId: stale.id });
    }
    const { data, error: enrolError } = await auth.mfa.enroll({ factorType: 'totp' });
    if (enrolError !== null) throw enrolError;
    factorId = data.id;
    enrolment = { qrCode: data.totp.qr_code, secret: data.totp.secret };
  }

  return (
    <main>
      <h1>{m.mfaHeading}</h1>
      {enrolment === undefined ? (
        <p>{m.mfaVerifyLead}</p>
      ) : (
        <>
          <p>{m.mfaEnrolLead}</p>
          <img src={enrolment.qrCode} alt={m.mfaQrAlt} width={180} height={180} />
          <p>
            {m.mfaSecret}: <code>{enrolment.secret}</code>
          </p>
        </>
      )}
      {error === 'code' ? (
        <p role="alert" className="qa-error">
          {m.codeRejected}
        </p>
      ) : null}
      <form action={verifyTotp} className="qa-form">
        <input type="hidden" name="factorId" value={factorId} />
        <label htmlFor="code">{m.code}</label>
        <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
        <button type="submit">{m.verify}</button>
      </form>
    </main>
  );
}
