import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { getMessages } from '../../../../i18n/messages';
import { signUp } from '../../../../features/account/actions';
import { ActionForm } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).signUpHeading);

export default async function SignUpPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = accountMessages(locale);
  const { legal } = getMessages(locale);
  return (
    <>
      <h1>{m.signUpHeading}</h1>
      <ActionForm action={signUp} submit={m.signUp} results={m.results}>
        <input type="hidden" name="locale" value={locale} />
        <label htmlFor="email">{m.email}</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">{m.password}</label>
        <input id="password" name="password" type="password" autoComplete="new-password" minLength={12} aria-describedby="password-hint" required />
        <small id="password-hint">{m.passwordHint}</small>
        <p>
          {legal.signUpConsent} <a href={`/${locale}/terms`}>{legal.terms}</a> · <a href={`/${locale}/privacy`}>{legal.privacy}</a>
        </p>
      </ActionForm>
      <p>
        <a href={`/${locale}/sign-in`}>{m.haveAccount}</a>
      </p>
    </>
  );
}
