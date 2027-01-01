'use client';

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from 'react';
import { enrolTotp, verifyTotp, type ActionState, type TotpEnrolment } from './actions';
import type { Locale } from '../../i18n/config';
import type { AccountMessages } from './messages';

const OK: ReadonlySet<string> = new Set(['confirmationSent', 'resetSent', 'passwordChanged', 'saved', 'deletionScheduled']);

/** A form bound to a Server Action, with its outcome announced (`status` for success, `alert` for errors). */
export function ActionForm({
  action,
  submit,
  results,
  initial = {},
  keepValues = false,
  successLink,
  children,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  submit: string;
  results: AccountMessages['results'];
  /** An outcome to show from the start, when the action ended in a redirect to this form. */
  initial?: ActionState;
  /** For saved settings. React resets a form after its action, and a select goes back to the value it was first drawn with. */
  keepValues?: boolean;
  successLink?: { href: string; label: string; result: string };
  children?: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, initial);
  const { result } = state;
  const message = useRef<HTMLParagraphElement>(null);
  const arrived = initial.result;
  // The redirect took away the button that was pressed.
  useEffect(() => {
    if (arrived !== undefined) message.current?.focus();
  }, [arrived]);
  return (
    <form
      action={formAction}
      className="qm-form"
      onSubmit={(e) => {
        if (!pending && !keepValues) return;
        e.preventDefault();
        if (pending) return;
        const values = new FormData(e.currentTarget);
        startTransition(() => formAction(values));
      }}
    >
      {children}
      {/* Not `disabled`: that would drop the focus. */}
      <button type="submit" aria-disabled={pending}>
        {submit}
      </button>
      {result === undefined ? null : (
        <p ref={message} tabIndex={-1} role={OK.has(result) ? 'status' : 'alert'}>{results[result].replace('{detail}', state.detail ?? '')}</p>
      )}
      {successLink && result === successLink.result ? <a href={successLink.href}>{successLink.label}</a> : null}
    </form>
  );
}

type TotpMessages = Pick<AccountMessages, 'totpStart' | 'totpQrAlt' | 'totpSecret' | 'code' | 'verify' | 'results'>;

/** Enrols a TOTP factor on request and keeps the QR code on screen until a code verifies it. */
export function TotpSetup({ locale, next, m }: { locale: Locale; next: string; m: TotpMessages }) {
  const [enrolment, enrol, enrolling] = useActionState<TotpEnrolment>(() => enrolTotp(locale), {});
  if (enrolment.factorId === undefined) {
    return (
      <form action={enrol} className="qm-form" onSubmit={(e) => enrolling && e.preventDefault()}>
        <button type="submit" aria-disabled={enrolling}>
          {m.totpStart}
        </button>
        {enrolment.failed === true ? <p role="alert">{m.results.failed}</p> : null}
      </form>
    );
  }
  return (
    <>
      <img className="qm-qr" src={enrolment.qrCode} alt={m.totpQrAlt} width={180} height={180} />
      <p>
        {m.totpSecret}: <code className="qm-totp-secret">{enrolment.secret}</code>
      </p>
      <ActionForm action={verifyTotp} submit={m.verify} results={m.results}>
        <CodeFields locale={locale} next={next} factorId={enrolment.factorId} label={m.code} />
      </ActionForm>
    </>
  );
}

export function CodeFields({ locale, next, factorId, label }: { locale: string; next: string; factorId: string; label: string }) {
  return (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="next" value={next} />
      <input type="hidden" name="factorId" value={factorId} />
      <label htmlFor="code">{label}</label>
      <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
    </>
  );
}
