import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { LanguageSwitch } from '../../../components/shell/language-switch';
import { AuthScene } from '../../../features/account/auth-scene';
import { AuthSwitch } from '../../../features/account/auth-switch';
import { accountMessages } from '../../../features/account/messages';
import { isLocale } from '../../../i18n/config';
import { getMessages } from '../../../i18n/messages';
import '../../../features/account/account.css';
import '../../../features/account/auth.css';

/** A picture beside a short form. Of the site's header only the logo is left, which auth.css lays over the picture. */
export default async function AuthLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { noAccount, createOne, haveAccount, signIn, authLine } = accountMessages(locale);
  return (
    <div className="qm-auth">
      <div className="qm-auth-art qm-night">
        <AuthScene />
        <p>{authLine}</p>
      </div>
      <div className="qm-auth-side">
        <div className="qm-auth-top">
          <AuthSwitch locale={locale} m={{ noAccount, createOne, haveAccount, signIn }} />
          <LanguageSwitch locale={locale} messages={getMessages(locale).nav} />
        </div>
        <div className="qm-auth-box">{children}</div>
      </div>
    </div>
  );
}
