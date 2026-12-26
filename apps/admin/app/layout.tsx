import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// Pages render per request: Next only applies the per-request CSP nonce to its scripts when it renders dynamically.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Formla Admin',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0, padding: '2rem' }}>{children}</body>
    </html>
  );
}
