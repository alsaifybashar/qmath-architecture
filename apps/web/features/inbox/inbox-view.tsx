'use client';

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Pip } from '../../components/mascot/pip';
import '../../components/shell/pip-card.css';
import { shellMessages } from '../../components/shell/messages';
import { SignInPrompt, loadFailure } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { coursesHref } from '../lessons/bundles';
import { appendPage, inboxApi, inboxHref, type Notification } from './api';
import { inboxMessages } from './messages';

/** The in-app inbox (README §5.8): newest first, cursor-paged, read one or all. */
export function InboxView({ locale }: { locale: Locale }) {
  const m = inboxMessages(locale);
  const [items, setItems] = useState<Notification[] | 'signedOut' | 'failed'>();
  const [cursor, setCursor] = useState<string | null>(null);
  const [notice, setNotice] = useState<string>();
  const [loadingMore, setLoadingMore] = useState(false);
  const list = useRef<HTMLUListElement>(null);

  /** The pressed button goes away. A slow answer must not take the focus from where the student has gone since. */
  function moveFocus(button: HTMLElement | undefined, to: Element | null | undefined) {
    const at = document.activeElement;
    if (button && to instanceof HTMLElement && (at === null || at === document.body || at === button)) to.focus();
  }

  async function load(after?: string, button?: HTMLElement) {
    if (loadingMore) return;
    setNotice(undefined);
    setLoadingMore(button !== undefined);
    const r = await inboxApi.page(after);
    setLoadingMore(false);
    const heading = document.getElementById('qm-inbox');
    if (!r.ok || !Array.isArray(r.body?.items)) {
      if (after) return setNotice(m.failed);
      flushSync(() => setItems(r.ok ? 'failed' : loadFailure(r.status)));
      return button?.isConnected ? undefined : moveFocus(button, heading);
    }
    const shown = after && Array.isArray(items) ? items.length : 0;
    const page = r.body.items;
    const next = r.body.nextCursor ?? null;
    flushSync(() => {
      setItems((old) => (after && Array.isArray(old) ? appendPage(old, page) : page));
      if (!after) setCursor(next);
    });
    const rows = list.current?.children;
    if (!after) return moveFocus(button, rows?.[0] ?? heading);
    setNotice(m.didLoad((rows?.length ?? 0) - shown));
    moveFocus(button, rows?.[shown] ?? (next === null ? rows?.[shown - 1] : undefined));
    setCursor(next);
  }
  useEffect(() => {
    void load();
  }, []);

  async function markRead(id: string, button?: HTMLElement) {
    // Emptied first: the same words twice are not announced again.
    setNotice(undefined);
    const r = id === 'all' ? await inboxApi.readAll() : await inboxApi.read(id);
    // 404: retention already removed it, so there is nothing left to mark.
    if (!r.ok && r.status !== 404) return setNotice(m.failed);
    setNotice(id === 'all' ? m.didReadAll : m.didRead);
    // "Mark all" stays while there are older ones.
    if (button && !(id === 'all' && cursor)) moveFocus(button, id === 'all' ? list.current?.firstElementChild : button.closest('li'));
    setItems((old) => (Array.isArray(old) ? old.map((n) => (id === 'all' || n.notificationId === id ? { ...n, read: true } : n)) : old));
  }

  if (items === undefined) return <p role="status">{m.loading}</p>;
  if (items === 'signedOut') return <SignInPrompt locale={locale} page />;
  if (items === 'failed') {
    return (
      <div className="qm-notice">
        <p role="status">{loadingMore ? m.loading : m.unavailable}</p>
        <button
          type="button"
          aria-disabled={loadingMore}
          onClick={(e) => void load(undefined, e.currentTarget)}
        >
          {m.retry}
        </button>
      </div>
    );
  }
  const when = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <section className="qm-inbox">
      {items.some((n) => !n.read) || cursor ? (
        <button type="button" onClick={(e) => void markRead('all', e.currentTarget)}>
          {m.markAllRead}
        </button>
      ) : null}
      <p role="status">{notice}</p>
      {items.length === 0 ? (
        <div className="qm-card qm-pip-card">
          <Pip pose="sleeping" size={96} />
          <p>{m.empty}</p>
          <a className="qm-button" href={coursesHref(locale)}>
            {shellMessages(locale).toCourses}
          </a>
        </div>
      ) : null}
      <ul className="qm-inbox-list" ref={list}>
        {items.map((n) => {
          const href = inboxHref(n.link, locale);
          const heading = `qm-inbox-${n.notificationId}`;
          return (
            <li key={n.notificationId} tabIndex={-1} data-read={n.read}>
              <div>
                <h2 id={heading}>
                  {n.read ? null : <span className="qm-inbox-unread">{m.unread}</span>}{' '}
                  {n.title[locale]}
                </h2>
                <p>{n.body[locale]}</p>
              </div>
              <div className="qm-inbox-meta">
                <time dateTime={n.createdAt}>{when.format(new Date(n.createdAt))}</time>
                {href || !n.read ? (
                  <p className="qm-actions">
                    {href ? (
                      <a className="qm-button qm-button-secondary" href={href} aria-describedby={heading} onClick={() => void (n.read || markRead(n.notificationId))}>
                        {m.open}
                      </a>
                    ) : null}
                    {n.read ? null : (
                      <button type="button" className="qm-button-quiet" onClick={(e) => void markRead(n.notificationId, e.currentTarget)}>
                        {m.markRead}
                      </button>
                    )}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {cursor ? (
        <button type="button" aria-disabled={loadingMore} onClick={(e) => void load(cursor, e.currentTarget)}>
          {m.more}
        </button>
      ) : null}
    </section>
  );
}
