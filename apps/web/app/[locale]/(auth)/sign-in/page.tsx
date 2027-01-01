import { safeNextPath } from '@qmath/authz';
import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { signInWithPassword, signInWithProvider } from '../../../../features/account/actions';
import { ActionForm } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';
import { enabledProviders } from '../../../../features/account/providers';

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ next?: string; reauth?: string }> };

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).signInHeading);

export default async function SignInPage({ params, searchParams }: Props) {
  const [{ locale }, { next = '', reauth }] = await Promise.all([params, searchParams]);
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
      <p>{m.signInLead}</p>
      {reauth === '1' ? <p role="status">{m.reauthLead}</p> : null}
      <ActionForm action={signInWithPassword} submit={m.signIn} results={m.results}>
        {hidden}
        <label htmlFor="email">{m.email}</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">{m.password}</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
      </ActionForm>
      <p><a href={`/${locale}/forgot-password`}>{m.forgotHeading}</a></p>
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
        <a href={`/${locale}/sign-up${next ? `?next=${encodeURIComponent(safeNextPath(next, `/${locale}/dashboard`))}` : ''}`}>{m.noAccount}</a>
      </p>
    </>
  );
}
