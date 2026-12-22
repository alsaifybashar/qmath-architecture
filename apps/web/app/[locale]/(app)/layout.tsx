import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import '../../../design/tokens.css';
import { AppNav } from '../../../components/shell/app-nav';
import { shellMessages } from '../../../components/shell/messages';
import { ModuleStatusProvider } from '../../../components/shell/module-status';
import { isLocale } from '../../../i18n/config';

/** The app shell: skip link, section navigation and module availability. Renders without any API call. */
export default async function AppLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { skipToContent, mainNav, sections, account, unavailableBadge } = shellMessages(locale);
  return (
    <ModuleStatusProvider>
      <a href="#qm-content" className="qm-skip-link">
        {skipToContent}
      </a>
      <AppNav locale={locale} messages={{ mainNav, sections, account, unavailableBadge }} />
      <div id="qm-content" tabIndex={-1}>
        {children}
      </div>
    </ModuleStatusProvider>
  );
}
