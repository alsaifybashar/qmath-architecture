'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FocusDock } from '../../features/island/focus/dock';
import type { Locale } from '../../i18n/config';
import { isAvailable } from './client-config';
import type { ShellMessages } from './messages';
import { useListed, useModuleStatuses, useShown } from './module-status';
import { SECTIONS, isCurrentSection, sectionHref, type SectionKey } from './sections';
import { watchUnread } from './unread';
import './shell.css';

const ICONS: Record<SectionKey | 'account', string> = {
  dashboard: 'M3 11l9-8 9 8M5 9.5V20h5v-6h4v6h5V9.5',
  courses: 'M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 21h15',
  exams: 'M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h5',
  planner: 'M5 21V4M5 4h11l-2 4 2 4H5',
  tutor: 'M9 18h6M10 21h4M12 3a6 6 0 00-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0012 3z',
  island: 'M3 19c3 2 6 2 9 0s6-2 9 0M8 15a4 4 0 018 0zM12 6v5M9 8l3-2 3 2',
  inbox: 'M3 6h18v12H3zM3 7l9 6 9-6',
  account: 'M12 4a4 4 0 100 8 4 4 0 000-8zM4 21c0-4.4 3.6-7 8-7s8 2.6 8 7',
};

function NavIcon({ name }: { name: SectionKey | 'account' }) {
  return (
    <svg className="qm-nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={ICONS[name]} />
    </svg>
  );
}

type NavMessages = Pick<ShellMessages, 'mainNav' | 'sections' | 'account' | 'unavailableBadge' | 'unread'>;

export function UnreadBadge({ count, label }: { count: number; label: string }) {
  return (
    <span className="qm-count" role="img" aria-label={`${label}: ${count}`}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** Links stay usable for a module in maintenance: its page explains it. A module flagged off has no entry, even briefly. */
export function AppNav({ locale, messages }: { locale: Locale; messages: NavMessages }) {
  const pathname = usePathname();
  const statuses = useModuleStatuses();
  const listed = useListed();
  const account = `/${locale}/account`;

  const inbox = useShown('notifications');
  const [unread, setUnread] = useState(0);
  useEffect(() => (inbox ? watchUnread(setUnread) : undefined), [inbox, pathname]);

  return (
    <>
    <nav aria-label={messages.mainNav} className="qm-app-nav">
      <ul>
        {SECTIONS.filter(({ module }) => listed(module)).map(({ key, module }) => (
          <li key={key}>
            <a href={sectionHref(locale, key)} aria-current={isCurrentSection(pathname, locale, key) ? 'page' : undefined}>
              <NavIcon name={key} />
              <span>{messages.sections[key]}</span>
              {isAvailable(statuses, module) ? null : <span className="qm-badge">{messages.unavailableBadge}</span>}
              {key === 'inbox' && inbox && unread > 0 ? (
                <>
                  {' '}
                  <UnreadBadge count={unread} label={messages.unread} />
                </>
              ) : null}
            </a>
          </li>
        ))}
        {/* Not gated by the profile module: signing out and the privacy rights must stay reachable. */}
        <li>
          <a href={account} aria-current={pathname === account ? 'page' : undefined}>
            <NavIcon name="account" />
            <span>{messages.account}</span>
          </a>
        </li>
      </ul>
    </nav>
    <FocusDock locale={locale} />
    </>
  );
}
