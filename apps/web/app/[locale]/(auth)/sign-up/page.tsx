import { notFound } from 'next/navigation';
import { isLocale } from '../../../../i18n/config';
import { signUp } from '../../../../features/account/actions';
import { ActionForm } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';

export default async function SignUpPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = accountMessages(locale);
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
      </ActionForm>
      <p>
        <a href={`/${locale}/sign-in`}>{m.haveAccount}</a>
      </p>
    </>
  );
}
