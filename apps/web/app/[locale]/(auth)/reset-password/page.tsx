import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { changePassword } from '../../../../features/account/actions';
import { ActionForm } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';
import { requireSignedIn } from '../../../../features/account/session';

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).resetHeading);

export default async function ResetPasswordPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireSignedIn(locale, `/${locale}/reset-password`);
  const m = accountMessages(locale);
  return <>
    <h1>{m.resetHeading}</h1>
    <p>{m.resetLead}</p>
    <ActionForm action={changePassword} submit={m.changePassword} results={m.results} successLink={{ href: `/${locale}/dashboard`, label: m.continueToApp, result: 'passwordChanged' }}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="recovery" value="1" />
      <label htmlFor="new-password">{m.newPassword}</label>
      <input id="new-password" name="password" type="password" autoComplete="new-password" minLength={12} aria-describedby="password-hint" required />
      <small id="password-hint">{m.passwordHint}</small>
    </ActionForm>
  </>;
}
