import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { getMessages } from '../../../../i18n/messages';
import { signInWithProvider, signUp } from '../../../../features/account/actions';
import { ActionForm } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';
import { signupPilotEnabled } from '../../../../features/account/signup-pilot';
import { enabledProviders } from '../../../../features/account/providers';
import { safeNextPath } from '@qmath/authz';

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).signUpHeading);

export default async function SignUpPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ next?: string }> }) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const m = accountMessages(locale);
  const { legal } = getMessages(locale);
  const providers = signupPilotEnabled() ? [] : enabledProviders();
  const next = query.next ? safeNextPath(query.next, `/${locale}/dashboard`) : '';
  return (
    <>
      <h1>{m.signUpHeading}</h1>
      <p>{m.signUpLead}</p>
      <ActionForm action={signUp} submit={m.signUp} results={m.results}>
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="next" value={next} />
        {signupPilotEnabled() ? (
          <label className="qm-check">
            <input name="adultConfirmed" type="checkbox" required /> {m.signupAdultLabel}
          </label>
        ) : null}
        <label htmlFor="email">{m.email}</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="displayName">{m.displayName}</label>
        <input id="displayName" name="displayName" autoComplete="nickname" maxLength={80} required />
        <label htmlFor="password">{m.password}</label>
        <input id="password" name="password" type="password" autoComplete="new-password" minLength={12} aria-describedby="password-hint" required />
        <small id="password-hint">{m.passwordHint}</small>
        <p>
          {legal.signUpConsent} <a href={`/${locale}/terms`}>{legal.terms}</a> · <a href={`/${locale}/privacy`}>{legal.privacy}</a>
        </p>
      </ActionForm>
      {providers.length > 0 ? (
        <div className="qm-quiet">
          <h2>{m.orContinueWith}</h2>
          {providers.map((provider) => (
            <ActionForm key={provider} action={signInWithProvider} submit={m.providers[provider]} results={m.results}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="next" value={next} />
              <input type="hidden" name="intent" value="signup" />
              <input type="hidden" name="provider" value={provider} />
            </ActionForm>
          ))}
        </div>
      ) : null}
      <p>
        <a href={`/${locale}/sign-in${next ? `?next=${encodeURIComponent(next)}` : ''}`}>{m.haveAccount}</a>
      </p>
    </>
  );
}
