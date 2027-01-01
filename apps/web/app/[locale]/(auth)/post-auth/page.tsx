import { safeNextPath } from '@qmath/authz';
import { notFound, redirect } from 'next/navigation';
import { isLocale } from '../../../../i18n/config';
import { readMe } from '../../../../features/account/profile-theme';
import { completeProfilePath, homePath, postAuthPath, requireSignedIn } from '../../../../features/account/session';

/** After sign-in and any TOTP challenge, require a usable profile before entering the platform. */
export default async function PostAuthPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const next = safeNextPath(query.next, homePath(locale));
  await requireSignedIn(locale, postAuthPath(locale, next));
  // Not a gate: with the profile module down or in maintenance the student still gets in, and is asked next time.
  const profile = await readMe().catch(() => undefined);
  if (profile?.status === 200 && !String(profile.body?.['displayName'] ?? '').trim()) redirect(completeProfilePath(locale, next));
  redirect(next);
}
