import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { signInWithPassword } from '../../../../features/account/actions';
import { ActionForm, PasswordField } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';
import { ProviderForms } from '../../../../features/account/provider-forms';
import { enabledProviders } from '../../../../features/account/providers';

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ next?: string; reauth?: string }> };

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).signInHeading);

export default async function SignInPage({ params, searchParams }: Props) {
  const [{ locale }, { next = '', reauth }] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const m = accountMessages(locale);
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
      <ProviderForms providers={enabledProviders()} m={m}>{hidden}</ProviderForms>
      <ActionForm keepValues action={signInWithPassword} submit={m.signIn} results={m.results}>
        {hidden}
        <label htmlFor="email">{m.email}</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <PasswordField id="password" label={m.password} forgot={`/${locale}/forgot-password`} m={m} />
      </ActionForm>
    </>
  );
}
