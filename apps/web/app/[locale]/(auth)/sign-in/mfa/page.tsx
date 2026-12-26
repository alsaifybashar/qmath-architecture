import { safeNextPath } from '@qmath/authz';
import { notFound, redirect } from 'next/navigation';
import { pageMetadata } from '../../../../../components/shell/page-metadata';
import { isLocale } from '../../../../../i18n/config';
import { verifyTotp } from '../../../../../features/account/actions';
import { ActionForm, CodeFields } from '../../../../../features/account/forms';
import { accountMessages } from '../../../../../features/account/messages';
import { homePath, sessionClient, signInPath, totpStep } from '../../../../../features/account/session';

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ next?: string }> };

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).mfaHeading);

/** Every sign-in lands here: an account with a verified TOTP factor verifies a code, every other one goes straight on. */
export default async function SignInMfaPage({ params, searchParams }: Props) {
  const [{ locale }, query, { auth }] = await Promise.all([params, searchParams, sessionClient()]);
  if (!isLocale(locale)) notFound();
  const next = safeNextPath(query.next, homePath(locale));
  const [{ data: level }, { data: factors }] = await Promise.all([auth.mfa.getAuthenticatorAssuranceLevel(), auth.mfa.listFactors()]);
  const step = totpStep(level, factors?.totp);
  if (step === 'sign-in') redirect(signInPath(locale, next));
  const factor = factors?.totp.find((f) => f.status === 'verified');
  if (step === 'continue' || factor === undefined) redirect(next);
  const m = accountMessages(locale);
  return (
    <>
      <h1>{m.mfaHeading}</h1>
      <p>{m.mfaLead}</p>
      <ActionForm action={verifyTotp} submit={m.verify} results={m.results}>
        <CodeFields locale={locale} next={next} factorId={factor.id} label={m.code} />
      </ActionForm>
    </>
  );
}
