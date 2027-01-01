import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { resendConfirmation } from '../../../../features/account/actions';
import { ActionForm } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';
import { safeNextPath } from '@qmath/authz';

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).checkEmailHeading);

export default async function CheckEmailPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ next?: string }> }) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const m = accountMessages(locale);
  const next = query.next ? safeNextPath(query.next, `/${locale}/dashboard`) : '';
  return <>
    <h1>{m.checkEmailHeading}</h1>
    <p>{m.checkEmailLead}</p>
    <div className="qm-quiet qm-auth-reset">
      <h2>{m.resendHeading}</h2>
      <ActionForm action={resendConfirmation} submit={m.resend} results={m.results}>
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="next" value={next} />
        <label htmlFor="resend-email">{m.email}</label>
        <input id="resend-email" name="email" type="email" autoComplete="email" required />
      </ActionForm>
    </div>
    <p><a href={`/${locale}/sign-in`}>{m.haveAccount}</a></p>
  </>;
}
