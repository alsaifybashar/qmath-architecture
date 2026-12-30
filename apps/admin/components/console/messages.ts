import { resolveLocale } from '@qmath/server';
import { headers } from 'next/headers';
import type { NavGroupKey, SectionKey } from './sections';

type Locale = 'en' | 'sv';

export interface ConsoleMessages {
  consoleName: string;
  mainNav: string;
  sections: Record<SectionKey, string>;
  navGroups: Record<NavGroupKey, string>;
  signOut: string;
  comingSoon: string;
  signInHeading: string;
  signInLead: string;
  email: string;
  sendLink: string;
  linkSent: string;
  mfaHeading: string;
  mfaEnrolLead: string;
  mfaStart: string;
  mfaSecret: string;
  mfaQrAlt: string;
  mfaVerifyLead: string;
  code: string;
  verify: string;
  codeRejected: string;
  noAccessHeading: string;
  noAccessBody: string;
}

const MESSAGES: Record<Locale, ConsoleMessages> = {
  en: {
    consoleName: 'Formla admin',
    mainNav: 'Console',
    sections: {
      overview: 'Overview',
      users: 'Users',
      gdpr: 'GDPR requests',
      billing: 'Billing',
      content: 'Content',
      maintenance: 'Maintenance',
      health: 'Health',
      flags: 'Feature flags',
      costs: 'Costs',
      audit: 'Audit log',
    },
    navGroups: { overview: '', content: 'Content', people: 'People', money: 'Money', operations: 'Operations' },
    signOut: 'Sign out',
    comingSoon: 'This view is on its way.',
    signInHeading: 'Sign in',
    signInLead: 'Admin accounts are invite-only. Enter your work e-mail and we send you a sign-in link.',
    email: 'E-mail',
    sendLink: 'Send sign-in link',
    linkSent: 'If this address belongs to an admin, a sign-in link is on its way.',
    mfaHeading: 'Two-factor authentication',
    mfaEnrolLead: 'Admins must use an authenticator app. Set one up, scan the code or enter the key by hand, then type the 6-digit code.',
    mfaStart: 'Set up authenticator',
    mfaSecret: 'Setup key',
    mfaQrAlt: 'QR code for your authenticator app',
    mfaVerifyLead: 'Enter the 6-digit code from your authenticator app.',
    code: 'Code',
    verify: 'Verify',
    codeRejected: 'That code did not work. Try the current code.',
    noAccessHeading: 'No admin access',
    noAccessBody: 'This account is not an admin. Sign out and use your admin account.',
  },
  sv: {
    consoleName: 'Formla admin',
    mainNav: 'Konsol',
    sections: {
      overview: 'Översikt',
      users: 'Användare',
      gdpr: 'GDPR-ärenden',
      billing: 'Fakturering',
      content: 'Innehåll',
      maintenance: 'Underhåll',
      health: 'Hälsa',
      flags: 'Funktionsflaggor',
      costs: 'Kostnader',
      audit: 'Granskningslogg',
    },
    navGroups: { overview: '', content: 'Innehåll', people: 'Personer', money: 'Ekonomi', operations: 'Drift' },
    signOut: 'Logga ut',
    comingSoon: 'Den här vyn kommer snart.',
    signInHeading: 'Logga in',
    signInLead: 'Adminkonton skapas bara via inbjudan. Ange din jobbmejl så skickar vi en inloggningslänk.',
    email: 'E-post',
    sendLink: 'Skicka inloggningslänk',
    linkSent: 'Om adressen tillhör en admin är en inloggningslänk på väg.',
    mfaHeading: 'Tvåstegsverifiering',
    mfaEnrolLead: 'Admins måste använda en autentiseringsapp. Konfigurera en, skanna koden eller skriv in nyckeln och ange sedan den 6-siffriga koden.',
    mfaStart: 'Konfigurera autentiseringsapp',
    mfaSecret: 'Nyckel',
    mfaQrAlt: 'QR-kod för din autentiseringsapp',
    mfaVerifyLead: 'Ange den 6-siffriga koden från din autentiseringsapp.',
    code: 'Kod',
    verify: 'Verifiera',
    codeRejected: 'Koden fungerade inte. Försök med den aktuella koden.',
    noAccessHeading: 'Ingen adminbehörighet',
    noAccessBody: 'Det här kontot är inte en admin. Logga ut och använd ditt adminkonto.',
  },
};

export function consoleMessages(locale: Locale): ConsoleMessages {
  return MESSAGES[locale];
}

/** The console follows the browser language; the admin app has no locale in its paths. */
export async function requestMessages(): Promise<{ locale: Locale; m: ConsoleMessages }> {
  const locale = resolveLocale((await headers()).get('accept-language'));
  return { locale, m: MESSAGES[locale] };
}
