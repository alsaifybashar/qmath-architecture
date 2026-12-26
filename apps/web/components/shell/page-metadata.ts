import type { Metadata } from 'next';
import { isLocale, type Locale } from '../../i18n/config';

export const pageTitle = (name: string) => `${name} · Formla`;

/** A page's `generateMetadata`: its name in the page's language, before the product name (WCAG 2.4.2). */
export function pageMetadata(name: (locale: Locale) => string) {
  return async ({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> => {
    const { locale } = await params;
    return isLocale(locale) ? { title: pageTitle(name(locale)) } : {};
  };
}
