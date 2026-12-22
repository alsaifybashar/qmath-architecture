import type { Viewport } from 'next';
import localFont from 'next/font/local';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import '../design/tokens.css';
import { DEFAULT_LOCALE, LOCALE_HEADER, isLocale } from '../i18n/config';

// Pages render per request: Next only applies the per-request CSP nonce to its scripts when it renders dynamically.
export const dynamic = 'force-dynamic';

export const viewport: Viewport = { themeColor: '#0c0d0e', colorScheme: 'dark' };

const outfit = localFont({ src: '../design/fonts/outfit-latin.woff2', weight: '100 900', variable: '--qm-font-outfit', display: 'swap' });

export default async function RootLayout({ children }: { children: ReactNode }) {
  const requested = (await headers()).get(LOCALE_HEADER);
  const locale = isLocale(requested) ? requested : DEFAULT_LOCALE;
  return (
    <html lang={locale} className={outfit.variable}>
      <body>{children}</body>
    </html>
  );
}
