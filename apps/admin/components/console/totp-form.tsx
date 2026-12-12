'use client';

import { useActionState } from 'react';
import { enrolTotp, verifyTotp, type TotpState } from './actions';
import type { ConsoleMessages } from './messages';

type TotpMessages = Pick<
  ConsoleMessages,
  'mfaEnrolLead' | 'mfaStart' | 'mfaSecret' | 'mfaQrAlt' | 'mfaVerifyLead' | 'code' | 'verify' | 'codeRejected'
>;

/** Enrol (when the admin has no verified factor) and verify, keeping the QR code on screen across a wrong code. */
export function TotpForm({ factorId, m }: { factorId: string | undefined; m: TotpMessages }) {
  const [enrolled, enrol, enrolling] = useActionState<TotpState>(enrolTotp, {});
  const [{ rejected }, verify, verifying] = useActionState(verifyTotp, { rejected: false });
  const activeFactor = factorId ?? enrolled.factorId;

  if (activeFactor === undefined) {
    return (
      <form action={enrol} className="qa-form">
        <p>{m.mfaEnrolLead}</p>
        <button type="submit" disabled={enrolling}>
          {m.mfaStart}
        </button>
      </form>
    );
  }
  return (
    <>
      {enrolled.enrolment === undefined ? (
        <p>{m.mfaVerifyLead}</p>
      ) : (
        <>
          <p>{m.mfaEnrolLead}</p>
          <img src={enrolled.enrolment.qrCode} alt={m.mfaQrAlt} width={180} height={180} />
          <p>
            {m.mfaSecret}: <code>{enrolled.enrolment.secret}</code>
          </p>
        </>
      )}
      {rejected ? (
        <p role="alert" className="qa-error">
          {m.codeRejected}
        </p>
      ) : null}
      <form action={verify} className="qa-form">
        <input type="hidden" name="factorId" value={activeFactor} />
        <label htmlFor="code">{m.code}</label>
        <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
        <button type="submit" disabled={verifying}>
          {m.verify}
        </button>
      </form>
    </>
  );
}
