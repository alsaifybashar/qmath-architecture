'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { Locale } from '../../i18n/config';
import { isAvailable } from './client-config';
import type { ShellMessages } from './messages';
import { useListed, useModuleStatuses, useShown } from './module-status';
import { SECTIONS, isCurrentSection, sectionHref } from './sections';
import { watchUnread } from './unread';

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
  const list = useRef<HTMLUListElement>(null);

  const inbox = useShown('notifications');
  const [unread, setUnread] = useState(0);
  useEffect(() => (inbox ? watchUnread(setUnread) : undefined), [inbox, pathname]);

  // On a phone the row scrolls sideways: show the current page's pill. Not scrollIntoView, which can move the page too.
  useEffect(() => {
    const current = list.current?.querySelector<HTMLElement>('[aria-current]');
    if (list.current && current) list.current.scrollLeft = current.offsetLeft - (list.current.clientWidth - current.offsetWidth) / 2;
  }, [pathname]);

  return (
    <nav aria-label={messages.mainNav} className="qm-app-nav">
      <ul ref={list}>
        {SECTIONS.filter(({ module }) => listed(module)).map(({ key, module }) => (
          <li key={key}>
            <a href={sectionHref(locale, key)} aria-current={isCurrentSection(pathname, locale, key) ? 'page' : undefined}>
              {messages.sections[key]}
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
            {messages.account}
          </a>
        </li>
      </ul>
    </nav>
  );
}
