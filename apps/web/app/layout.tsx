import type { Viewport } from 'next';
import localFont from 'next/font/local';
import { cookies, headers } from 'next/headers';
import type { ReactNode } from 'react';
import '../design/tokens.css';
import { THEME_COOKIE, parseTheme, type Theme } from '../design/theme';
import { DEFAULT_LOCALE, LOCALE_HEADER, isLocale } from '../i18n/config';

// Pages render per request: Next only applies the per-request CSP nonce to its scripts when it renders dynamically, and the theme cookie is read here.
export const dynamic = 'force-dynamic';

const BAR = { light: '#ffffff', dark: '#0e1322' } as const;

async function theme(): Promise<Theme> {
  return parseTheme((await cookies()).get(THEME_COOKIE)?.value);
}

export async function generateViewport(): Promise<Viewport> {
  const t = await theme();
  if (t !== 'system') return { themeColor: BAR[t], colorScheme: t };
  return {
    themeColor: [
      { media: '(prefers-color-scheme: light)', color: BAR.light },
      { media: '(prefers-color-scheme: dark)', color: BAR.dark },
    ],
    colorScheme: 'light dark',
  };
}

const overlock = localFont({
  src: [
    { path: '../design/fonts/overlock-latin-400.woff2', weight: '400', style: 'normal' },
    { path: '../design/fonts/overlock-latin-700.woff2', weight: '700', style: 'normal' },
    { path: '../design/fonts/overlock-latin-900.woff2', weight: '900', style: 'normal' },
  ],
  variable: '--qm-font-overlock',
  display: 'swap',
});

export default async function RootLayout({ children }: { children: ReactNode }) {
  const requested = (await headers()).get(LOCALE_HEADER);
  const locale = isLocale(requested) ? requested : DEFAULT_LOCALE;
  return (
    <html lang={locale} data-theme={await theme()} className={overlock.variable}>
      <body>{children}</body>
    </html>
  );
}
