'use client';

import { usePathname } from 'next/navigation';
import type { Locale } from '../../i18n/config';
import { Pip } from '../mascot/pip';
import { shellMessages } from './messages';
import './pip-card.css';

/** What a section's first load failed with: only a 401 means the visitor has to sign in. */
export const loadFailure = (status: number): 'signedOut' | 'failed' => (status === 401 ? 'signedOut' : 'failed');

/** Shown instead of a section that needs an account; signing in leads back to the same page. With a message of its own it sits inside a lesson or an exercise, so it stays small. */
export function SignInPrompt({ locale, message }: { locale: Locale; message?: string }) {
  const m = shellMessages(locale);
  const next = usePathname();
  return (
    <div role="status" className={message === undefined ? 'qm-card qm-pip-card' : 'qm-card'}>
      {message === undefined ? <Pip pose="wave" size={96} /> : null}
      <p>{message ?? m.signedOut}</p>
      <p className="qm-actions">
        <a className="qm-button" href={`/${locale}/sign-in?next=${encodeURIComponent(next)}`}>
          {m.signIn}
        </a>
        <a className="qm-button qm-button-secondary" href={`/${locale}/sign-up`}>{m.createAccount}</a>
      </p>
    </div>
  );
}
