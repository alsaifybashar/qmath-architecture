import type { Metadata } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import '../components/console/console.css';
import '../components/ui/ui.css';
import '../design/tokens.css';

// Pages render per request: Next only applies the per-request CSP nonce to its scripts when it renders dynamically.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Formla Admin',
  robots: { index: false, follow: false },
};

// Self-hosted: the CSP allows no external font (ADR-0060 point 6, ADR-0062).
const nunito = localFont({ src: '../design/fonts/nunito-latin.woff2', weight: '400 900', variable: '--qa-font-nunito', display: 'swap' });

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={nunito.variable}>
      <body>{children}</body>
    </html>
  );
}
