'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import type { Locale } from '../../i18n/config';
import type { AccountMessages } from './messages';

/** The way to the other page, for a visitor who chose the wrong one. Nothing on the steps after signing in. */
export function AuthSwitch({ locale, m }: { locale: Locale; m: Pick<AccountMessages, 'noAccount' | 'createOne' | 'haveAccount' | 'signIn'> }) {
  const page = usePathname().split('/').slice(2).join('/');
  const next = useSearchParams().get('next');
  const to = (path: string) => `/${locale}/${path}${next ? `?next=${encodeURIComponent(next)}` : ''}`;
  if (['sign-up', 'check-email'].includes(page)) return <p>{m.haveAccount} <a href={to('sign-in')}>{m.signIn}</a></p>;
  if (['sign-in', 'forgot-password', 'auth-link-error'].includes(page)) return <p>{m.noAccount} <a href={to('sign-up')}>{m.createOne}</a></p>;
  return null;
}
