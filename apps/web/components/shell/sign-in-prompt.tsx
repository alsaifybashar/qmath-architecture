'use client';

import { usePathname } from 'next/navigation';
import type { Locale } from '../../i18n/config';
import { shellMessages } from './messages';

/** What a section's first load failed with: only a 401 means the visitor has to sign in. */
export const loadFailure = (status: number): 'signedOut' | 'failed' => (status === 401 ? 'signedOut' : 'failed');

/** Shown instead of a section that needs an account; signing in leads back to the same page. */
export function SignInPrompt({ locale, message }: { locale: Locale; message?: string }) {
  const m = shellMessages(locale);
  const next = usePathname();
  return (
    <div role="status" className="qm-card">
      <p>{message ?? m.signedOut}</p>
      <p className="qm-actions">
        <a className="qm-button" href={`/${locale}/sign-in?next=${encodeURIComponent(next)}`}>
          {m.signIn}
        </a>
        <a href={`/${locale}/sign-up`}>{m.createAccount}</a>
      </p>
    </div>
  );
}
