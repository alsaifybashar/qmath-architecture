'use client';

import { usePathname } from 'next/navigation';
import type { Locale } from '../../i18n/config';
import { isAvailable } from './client-config';
import type { ShellMessages } from './messages';
import { useListed, useModuleStatuses } from './module-status';
import { SECTIONS, isCurrentSection, sectionHref } from './sections';

type NavMessages = Pick<ShellMessages, 'mainNav' | 'sections' | 'account' | 'unavailableBadge'>;

/** Links stay usable for a module in maintenance: its page explains it. A module flagged off has no entry, even briefly. */
export function AppNav({ locale, messages }: { locale: Locale; messages: NavMessages }) {
  const pathname = usePathname();
  const statuses = useModuleStatuses();
  const listed = useListed();
  const account = `/${locale}/account`;
  return (
    <nav aria-label={messages.mainNav} className="qm-app-nav">
      <ul>
        {SECTIONS.filter(({ module }) => listed(module)).map(({ key, module }) => (
          <li key={key}>
            <a href={sectionHref(locale, key)} aria-current={isCurrentSection(pathname, locale, key) ? 'page' : undefined}>
              {messages.sections[key]}
              {isAvailable(statuses, module) ? null : <span className="qm-badge">{messages.unavailableBadge}</span>}
            </a>
          </li>
        ))}
        {/* Not gated by the profile module: signing out and the privacy rights must stay reachable. */}
        <li>
          <a href={account} aria-current={pathname === account ? 'page' : undefined}>
            {messages.account}
          </a>
        </li>
      </ul>
    </nav>
  );
}
