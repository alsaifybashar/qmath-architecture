import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { requestPasswordReset } from '../../../../features/account/actions';
import { ActionForm } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).forgotHeading);

export default async function ForgotPasswordPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = accountMessages(locale);
  return <>
    <h1>{m.forgotHeading}</h1>
    <p>{m.forgotLead}</p>
    <ActionForm action={requestPasswordReset} submit={m.sendReset} results={m.results}>
      <input type="hidden" name="locale" value={locale} />
      <label htmlFor="reset-email">{m.email}</label>
      <input id="reset-email" name="email" type="email" autoComplete="email" required />
    </ActionForm>
    <p><a href={`/${locale}/sign-in`}>{m.signIn}</a></p>
  </>;
}
