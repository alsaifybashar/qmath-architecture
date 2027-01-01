import { safeNextPath } from '@qmath/authz';
import { notFound, redirect } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { TotpSetup } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';
import { homePath, requireSignedIn, setupMfaPath } from '../../../../features/account/session';

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).setupMfaHeading);

export default async function SetupMfaPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const next = safeNextPath(query.next, homePath(locale));
  const totp = await requireSignedIn(locale, setupMfaPath(locale, next));
  if (totp.length > 0) redirect(next);
  const m = accountMessages(locale);
  return <>
    <h1>{m.setupMfaHeading}</h1>
    <p>{m.setupMfaLead}</p>
    <TotpSetup locale={locale} next={next} m={m} />
    <p><a href={next}>{m.skipMfa}</a></p>
  </>;
}
