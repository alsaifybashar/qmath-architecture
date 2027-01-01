'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type FocusEvent } from 'react';
import { FocusDock } from '../../features/island/focus/dock';
import type { Locale } from '../../i18n/config';
import { isAvailable } from './client-config';
import type { ShellMessages } from './messages';
import { useListed, useModuleStatuses, useShown } from './module-status';
import { SECTIONS, isCurrentSection, sectionHref, type SectionKey } from './sections';
import { watchUnread } from './unread';
import './shell.css';

/** On a phone, the first four entries are tabs and the rest is behind "More", so the row fits at 320 px. */
const TABS = 4;

type IconName = SectionKey | 'account' | 'more';

const ICONS: Record<IconName, string> = {
  dashboard: 'M3 11l9-8 9 8M5 9.5V20h5v-6h4v6h5V9.5',
  courses: 'M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 21h15',
  library: 'M2 20h20M4 20V5h4v15M8 20V8h4v12M13.5 6.5l3.5-1 3.8 13.7-3.5 1z',
  exams: 'M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h5',
  planner: 'M5 21V4M5 4h11l-2 4 2 4H5',
  tutor: 'M9 18h6M10 21h4M12 3a6 6 0 00-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0012 3z',
  island: 'M3 19c3 2 6 2 9 0s6-2 9 0M8 15a4 4 0 018 0zM12 6v5M9 8l3-2 3 2',
  inbox: 'M3 6h18v12H3zM3 7l9 6 9-6',
  account: 'M12 4a4 4 0 100 8 4 4 0 000-8zM4 21c0-4.4 3.6-7 8-7s8 2.6 8 7',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
};

function NavIcon({ name }: { name: IconName }) {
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

  // `?.()`: Safari 16 has no popover; there the list is part of the bar (shell.css).
  // An open panel would lie over the page as an unplaced list once the window gets the sidebar.
  const panel = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 60rem)');
    const close = () => panel.current?.hidePopover?.();
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);

  // Tabbing past the panel would put the focus on something behind it.
  const more = useRef<HTMLButtonElement>(null);
  const closeBehind = ({ relatedTarget: next }: FocusEvent) => {
    if (next && next !== more.current && !panel.current?.contains(next)) panel.current?.hidePopover?.();
  };

  const count = inbox && unread > 0 ? <UnreadBadge count={unread} label={messages.unread} /> : null;
  const items = [
    ...SECTIONS.filter(({ module }) => !module || listed(module)).map(({ key, module }) => ({
      key,
      href: sectionHref(locale, key),
      label: messages.sections[key],
      current: isCurrentSection(pathname, locale, key),
      available: !module || isAvailable(statuses, module),
    })),
    // Not gated by the profile module: signing out and the privacy rights must stay reachable.
    { key: 'account' as const, href: account, label: messages.account, current: pathname === account, available: true },
  ];
  const rest = items.slice(TABS);
  const entry = ({ key, href, label, current, available }: (typeof items)[number]) => (
    <li key={key}>
      <a href={href} aria-current={current ? 'page' : undefined}>
        <NavIcon name={key} />
        <span>
          {label}
          {available ? null : <span className="qm-badge"> {messages.unavailableBadge}</span>}
        </span>
        {key === 'inbox' && count ? <> {count}</> : null}
      </a>
    </li>
  );

  return (
    <>
      <nav aria-label={messages.mainNav} className="qm-app-nav">
        <ul className="qm-nav-tabs">{items.slice(0, TABS).map(entry)}</ul>
        {rest.length === 0 ? null : (
          <>
            {/* Wide screens hide the button and show the list in place (shell.css). */}
            <button ref={more} onBlur={closeBehind} type="button" className="qm-nav-more" popoverTarget="qm-nav-rest" aria-current={rest.some((i) => i.current) ? 'true' : undefined}>
              <NavIcon name="more" />
              <span>{messages.sections.more}</span>
              {rest.some((i) => i.key === 'inbox') && count ? <> {count}</> : null}
            </button>
            {/* Closed on a click too: a page restored by Back would still show it open. */}
            <ul ref={panel} id="qm-nav-rest" popover="auto" onBlur={closeBehind} onClick={(e) => e.currentTarget.hidePopover?.()}>
              {rest.map(entry)}
            </ul>
          </>
        )}
      </nav>
      <FocusDock locale={locale} />
    </>
  );
}
