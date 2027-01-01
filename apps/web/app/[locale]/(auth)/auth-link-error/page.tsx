import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { requestPasswordReset, resendConfirmation } from '../../../../features/account/actions';
import { ActionForm } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).authLinkHeading);

export default async function AuthLinkErrorPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ kind?: string }>;
}) {
  const [{ locale }, { kind }] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const m = accountMessages(locale);
  return <>
    <h1>{m.authLinkHeading}</h1>
    <p>{kind === 'reset' ? m.authLinkResetLead : kind === 'confirmation' ? m.linkFailed : m.authLinkSignInLead}</p>
    {kind === 'confirmation' ? (
      <div className="qm-quiet qm-auth-reset">
        <h2>{m.resendHeading}</h2>
        <ActionForm action={resendConfirmation} submit={m.resend} results={m.results}>
          <input type="hidden" name="locale" value={locale} />
          <label htmlFor="resend-email">{m.email}</label>
          <input id="resend-email" name="email" type="email" autoComplete="email" required />
        </ActionForm>
      </div>
    ) : kind === 'reset' ? (
      <div className="qm-quiet qm-auth-reset">
        <h2>{m.forgotHeading}</h2>
        <ActionForm action={requestPasswordReset} submit={m.sendReset} results={m.results}>
          <input type="hidden" name="locale" value={locale} />
          <label htmlFor="reset-email">{m.email}</label>
          <input id="reset-email" name="email" type="email" autoComplete="email" required />
        </ActionForm>
      </div>
    ) : null}
    <p><a href={`/${locale}/sign-in`}>{m.signIn}</a></p>
  </>;
}
