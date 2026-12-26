import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { requestPasswordReset, resendConfirmation, signInWithPassword, signInWithProvider } from '../../../../features/account/actions';
import { ActionForm } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';
import { enabledProviders } from '../../../../features/account/providers';

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ next?: string; reauth?: string; auth?: string }> };

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).signInHeading);

export default async function SignInPage({ params, searchParams }: Props) {
  const [{ locale }, { next = '', reauth, auth }] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const m = accountMessages(locale);
  const providers = enabledProviders();
  const hidden = (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="next" value={next} />
    </>
  );
  return (
    <>
      <h1>{m.signInHeading}</h1>
      {reauth === '1' ? <p role="status">{m.reauthLead}</p> : null}
      {auth === 'failed' ? (
        <div role="alert" className="qm-notice">
          <p>{m.linkFailed}</p>
        </div>
      ) : null}
      <ActionForm action={signInWithPassword} submit={m.signIn} results={m.results}>
        {hidden}
        <label htmlFor="email">{m.email}</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">{m.password}</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
      </ActionForm>
      {providers.length === 0 ? null : (
        <div className="qm-quiet">
          <h2>{m.orContinueWith}</h2>
          {providers.map((provider) => (
            <ActionForm key={provider} action={signInWithProvider} submit={m.providers[provider]} results={m.results}>
              {hidden}
              <input type="hidden" name="provider" value={provider} />
            </ActionForm>
          ))}
        </div>
      )}
      <p>
        <a href={`/${locale}/sign-up`}>{m.noAccount}</a>
      </p>
      {auth === 'failed' ? (
        <div className="qm-quiet qm-auth-reset">
          <h2>{m.resendHeading}</h2>
          <ActionForm action={resendConfirmation} submit={m.resend} results={m.results}>
            <input type="hidden" name="locale" value={locale} />
            <label htmlFor="resend-email">{m.email}</label>
            <input id="resend-email" name="email" type="email" autoComplete="email" required />
          </ActionForm>
        </div>
      ) : null}
      <div className="qm-quiet qm-auth-reset">
        <h2>{m.forgotHeading}</h2>
        <ActionForm action={requestPasswordReset} submit={m.sendReset} results={m.results}>
          <input type="hidden" name="locale" value={locale} />
          <label htmlFor="reset-email">{m.email}</label>
          <input id="reset-email" name="email" type="email" autoComplete="email" required />
        </ActionForm>
      </div>
    </>
  );
}
