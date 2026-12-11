import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isLocale } from '../../i18n/config';
import { getMessages } from '../../i18n/messages';

type LocaleParams = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: LocaleParams): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const { meta } = getMessages(locale);
  return { title: meta.title, description: meta.description };
}

export default async function LocaleLayout({ children, params }: LocaleParams & { children: ReactNode }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { nav } = getMessages(locale);
  return (
    <>
      <header style={{ display: 'flex', gap: '1rem', padding: '1rem', borderBottom: '1px solid #ddd' }}>
        <strong>Qmath</strong>
        <nav aria-label={nav.language} style={{ marginLeft: 'auto', display: 'flex', gap: '0.75rem' }}>
          <a href="/en" lang="en" hrefLang="en" aria-current={locale === 'en' ? 'true' : undefined}>
            {nav.english}
          </a>
          <a href="/sv" lang="sv" hrefLang="sv" aria-current={locale === 'sv' ? 'true' : undefined}>
            {nav.swedish}
          </a>
        </nav>
      </header>
      <main style={{ padding: '2rem' }}>{children}</main>
    </>
  );
}
