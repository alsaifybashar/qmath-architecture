import { safeNextPath } from '@qmath/authz';
import { notFound, redirect } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { isLocale } from '../../../../i18n/config';
import { completeProfile } from '../../../../features/account/actions';
import { ActionForm } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';
import { readMe } from '../../../../features/account/profile-theme';
import { completeProfilePath, homePath, requireSignedIn } from '../../../../features/account/session';

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).completeProfileHeading);

export default async function CompleteProfilePage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const next = safeNextPath(query.next, homePath(locale));
  await requireSignedIn(locale, completeProfilePath(locale, next));
  const profile = await readMe();
  if (profile.status === 200 && typeof profile.body?.displayName === 'string' && profile.body.displayName.trim()) redirect(next);
  const m = accountMessages(locale);
  return <>
    <h1>{m.completeProfileHeading}</h1>
    <p>{m.completeProfileLead}</p>
    {profile.status !== 200 ? <p role="alert">{m.results[profile.status === 503 ? 'unavailable' : 'failed']}</p> : (
      <ActionForm action={completeProfile} submit={m.continueToApp} results={m.results}>
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="next" value={next} />
        <label htmlFor="displayName">{m.displayName}</label>
        <input id="displayName" name="displayName" autoComplete="nickname" maxLength={80} required />
      </ActionForm>
    )}
  </>;
}
