'use client';

import { useEffect, useState } from 'react';
import { Pip } from '../../components/mascot/pip';
import '../../components/shell/pip-card.css';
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

  async function load(after?: string) {
    setLoadingMore(after !== undefined);
    const r = await inboxApi.page(after);
    setLoadingMore(false);
    if (!r.ok || !Array.isArray(r.body?.items)) return after ? setNotice(m.failed) : setItems(r.ok ? 'failed' : loadFailure(r.status));
    const page = r.body.items;
    setNotice(undefined);
    setItems((list) => (after && Array.isArray(list) ? appendPage(list, page) : page));
    setCursor(r.body.nextCursor ?? null);
  }
  useEffect(() => {
    void load();
  }, []);

  async function markRead(id: string) {
    const r = id === 'all' ? await inboxApi.readAll() : await inboxApi.read(id);
    // 404: retention already removed it, so there is nothing left to mark.
    if (!r.ok && r.status !== 404) return setNotice(m.failed);
    setNotice(undefined);
    setItems((list) => (Array.isArray(list) ? list.map((n) => (id === 'all' || n.notificationId === id ? { ...n, read: true } : n)) : list));
  }

  if (items === undefined) return <p role="status">{m.loading}</p>;
  if (items === 'signedOut') return <SignInPrompt locale={locale} />;
  if (items === 'failed') {
    return (
      <div className="qm-notice">
        <p role="status">{m.unavailable}</p>
        <button
          type="button"
          onClick={() => {
            setItems(undefined);
            void load();
          }}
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
        <button type="button" onClick={() => void markRead('all')}>
          {m.markAllRead}
        </button>
      ) : null}
      <p role="status">{notice}</p>
      {items.length === 0 ? (
        <div className="qm-card qm-pip-card">
          <Pip size={96} />
          <p>{m.empty}</p>
          <a className="qm-button" href={coursesHref(locale)}>
            {m.toCourses}
          </a>
        </div>
      ) : null}
      <ul className="qm-inbox-list">
        {items.map((n) => {
          const href = inboxHref(n.link, locale);
          return (
            <li key={n.notificationId} data-read={n.read}>
              <h2>
                {n.read ? null : <span className="qm-inbox-unread">{m.unread}</span>}{' '}
                {n.title[locale]}
              </h2>
              <p>{n.body[locale]}</p>
              <p className="qm-inbox-meta">
                <time dateTime={n.createdAt}>{when.format(new Date(n.createdAt))}</time>
                {href ? (
                  <a className="qm-button qm-button-secondary" href={href} onClick={() => void (n.read || markRead(n.notificationId))}>
                    {m.open}
                  </a>
                ) : null}
                {n.read ? null : (
                  <button type="button" className="qm-inbox-quiet" onClick={() => void markRead(n.notificationId)}>
                    {m.markRead}
                  </button>
                )}
              </p>
            </li>
          );
        })}
      </ul>
      {cursor ? (
        <button type="button" disabled={loadingMore} onClick={() => void load(cursor)}>
          {m.more}
        </button>
      ) : null}
    </section>
  );
}
