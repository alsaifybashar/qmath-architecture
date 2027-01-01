import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { getMessages } from '../../../../i18n/messages';
import { signUp } from '../../../../features/account/actions';
import { ActionForm, PasswordField } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';
import { ProviderForms } from '../../../../features/account/provider-forms';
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
  const hidden = (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="next" value={next} />
    </>
  );
  return (
    <>
      <h1>{m.signUpHeading}</h1>
      <p>{m.signUpLead}</p>
      <ProviderForms providers={providers} m={m}>
        {hidden}
        <input type="hidden" name="intent" value="signup" />
      </ProviderForms>
      <ActionForm keepValues action={signUp} submit={m.signUp} results={m.results}>
        {hidden}
        {signupPilotEnabled() ? (
          <label className="qm-check">
            <input name="adultConfirmed" type="checkbox" required /> {m.signupAdultLabel}
          </label>
        ) : null}
        <label htmlFor="email">{m.email}</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="displayName">{m.displayName}</label>
        <input id="displayName" name="displayName" autoComplete="nickname" maxLength={80} required />
        <PasswordField id="password" label={m.password} isNew m={m} />
      </ActionForm>
      <p className="qm-auth-terms">
        {legal.signUpConsent} <a href={`/${locale}/terms`}>{legal.terms}</a> · <a href={`/${locale}/privacy`}>{legal.privacy}</a>
      </p>
    </>
  );
}
