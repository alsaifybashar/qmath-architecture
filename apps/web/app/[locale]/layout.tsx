import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import '../../features/consent/consent.css';
import { AccountLinks } from '../../components/shell/account-links';
import { LanguageSwitch } from '../../components/shell/language-switch';
import { SiteLinks } from '../../components/shell/site-links';
import { notFoundMetadata } from '../../components/shell/not-found';
import { signupPilotEnabled } from '../../features/account/signup-pilot';
import { ConsentBanner } from '../../features/consent/banner';
import { hasSessionCookie } from '../../features/account/session-cookie';
import { isLocale } from '../../i18n/config';
import { getMessages } from '../../i18n/messages';
import { Tracking } from '../../tracking/tracking';

type LocaleParams = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: LocaleParams): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return notFoundMetadata();
  const { meta } = getMessages(locale);
  return { title: meta.title, description: meta.description };
}

export default async function LocaleLayout({ children, params }: LocaleParams & { children: ReactNode }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { nav, legal, home } = getMessages(locale);
  const signedIn = hasSessionCookie((await cookies()).getAll());
  const trackingPaused = signupPilotEnabled();
  return (
    <>
      <header className="qm-site-header">
        <a href={`/${locale}`} className="qm-brand">
          <svg aria-hidden="true" width="26" height="26" viewBox="0 0 26 26" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 6.5c4.5 0 5.5 3 5.5 5.5s-2 5.5-5.5 5.5-5.5-2.5-5.5-5.5M17 17l7 7" />
          </svg>
          Formla
        </a>
        <SiteLinks locale={locale} messages={nav} />
        <LanguageSwitch locale={locale} messages={nav} />
        {signedIn ? null : <AccountLinks locale={locale} messages={home} />}
      </header>
      <main className="qm-main">{children}</main>
      <footer className="qm-site-footer">
        <nav aria-label={legal.nav}>
          <a href={`/${locale}/privacy`}>{legal.privacy}</a>
          <a href={`/${locale}/terms`}>{legal.terms}</a>
          <a href={`/${locale}/cookies`}>{legal.cookies}</a>
        </nav>
        {/* No non-essential event leaves the browser before the student has chosen here (PRV-01). */}
        <ConsentBanner locale={locale} trackingPaused={trackingPaused} />
      </footer>
      {trackingPaused ? null : <Tracking />}
    </>
  );
}
