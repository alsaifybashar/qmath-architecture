'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { switchLocale, type Locale } from '../../i18n/config';
import type { Messages } from '../../i18n/messages';

/** The same page in the other language, so nobody loses their place. */
export function LanguageSwitch({ locale, messages }: { locale: Locale; messages: Messages['nav'] }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();

  // The root layout sets `lang`, but it does not render again when saving the profile moves the app to another language.
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  return (
    <nav aria-label={messages.language}>
      <a href={switchLocale(pathname, search, 'en')} lang="en" hrefLang="en" aria-current={locale === 'en' ? 'true' : undefined}>
        {messages.english}
      </a>
      <a href={switchLocale(pathname, search, 'sv')} lang="sv" hrefLang="sv" aria-current={locale === 'sv' ? 'true' : undefined}>
        {messages.swedish}
      </a>
    </nav>
  );
}
