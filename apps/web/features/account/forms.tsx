'use client';

import { startTransition, useActionState, useEffect, useRef, useState, type ReactNode } from 'react';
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
  submit: ReactNode;
  results: AccountMessages['results'];
  /** An outcome to show from the start, when the action ended in a redirect to this form. */
  initial?: ActionState;
  /** For saved settings, and so that a refused sign-in leaves the email and the password to correct. React resets a form after its action, and a select goes back to the value it was first drawn with. */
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
  // In a low window the message is below the edge. Not in jsdom.
  useEffect(() => {
    if (state.result !== undefined) message.current?.scrollIntoView?.({ block: 'nearest' });
  }, [state]);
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

/** A password that the student can read while typing it. */
export function PasswordField({ id, label, isNew = false, forgot, m }: { id: string; label: string; isNew?: boolean; forgot?: string; m: Pick<AccountMessages, 'show' | 'hide' | 'password' | 'passwordHint' | 'forgotHeading'> }) {
  const [isShown, setIsShown] = useState(false);
  return (
    <>
      <div className="qm-field-top">
        <label htmlFor={id}>{label}</label>
        {forgot === undefined ? null : <a href={forgot}>{m.forgotHeading}</a>}
      </div>
      <div className="qm-password">
        <input id={id} name="password" type={isShown ? 'text' : 'password'} autoComplete={isNew ? 'new-password' : 'current-password'} autoCapitalize="none" spellCheck={false} {...(isNew ? { minLength: 12, 'aria-describedby': `${id}-hint` } : {})} required />
        {/* Not in an `aria-label`: that would make it a second field called "Password" for a label search. */}
        <button type="button" onClick={() => setIsShown(!isShown)}>
          {isShown ? m.hide : m.show}
          <span className="qm-auth-hidden"> {m.password.toLowerCase()}</span>
        </button>
      </div>
      {isNew ? <small id={`${id}-hint`}>{m.passwordHint}</small> : null}
    </>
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
