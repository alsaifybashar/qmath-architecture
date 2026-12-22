'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Locale } from '../../i18n/config';
import { copyText, plannerApi, type IcalFeedState } from './api';
import type { PlannerMessages } from './messages';

export type FeedView = IcalFeedState | 'failed' | undefined;

interface BodyProps {
  m: PlannerMessages;
  locale: Locale;
  feed: FeedView;
  /** The secret URL, only in memory and only right after it was created. */
  url: string | undefined;
  busy: boolean;
  onLoad: () => void;
  onCreate: () => void;
  onCopy: () => void;
  onRemove: () => void;
}

export function CalendarFeedBody({ m, locale, feed, url, busy, onLoad, onCreate, onCopy, onRemove }: BodyProps) {
  if (feed === undefined) return null;
  if (feed === 'failed') {
    return (
      <>
        <p>{m.feedUnavailable}</p>
        <button type="button" onClick={onLoad}>
          {m.retry}
        </button>
      </>
    );
  }
  const remove = (
    <button type="button" aria-disabled={busy} onClick={onRemove}>
      {m.feedRemove}
    </button>
  );
  if (url !== undefined) {
    return (
      <>
        <p>
          <strong>{m.feedOnce}</strong> {m.feedPrivate}
        </p>
        <label className="qm-planner-feed-url">
          {m.feedLabel}
          <input readOnly autoFocus autoComplete="off" spellCheck={false} value={url} onFocus={(e) => e.target.select()} />
        </label>
        <div className="qm-actions">
          <button type="button" className="qm-button" onClick={onCopy}>
            {m.feedCopy}
          </button>
          {remove}
        </div>
      </>
    );
  }
  return (
    <>
      {feed.exists ? (
        <p>
          {m.feedExists} {feed.createdAt ? m.feedCreated(new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(feed.createdAt))) : null}
        </p>
      ) : (
        <>
          <p>{m.feedIntro}</p>
          <p>{m.feedPrivate}</p>
        </>
      )}
      <div className="qm-actions">
        <button type="button" aria-disabled={busy} onClick={onCreate}>
          {feed.exists ? m.feedReplace : m.feedCreate}
        </button>
        {feed.exists ? remove : null}
      </div>
    </>
  );
}

/** The private calendar feed (README §5.7). It loads on its own, so its failure never touches the planner items. */
export function CalendarFeed({ m, locale }: { m: PlannerMessages; locale: Locale }) {
  const [feed, setFeed] = useState<FeedView>();
  const [url, setUrl] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    const r = await plannerApi.feed();
    setFeed(r.ok && typeof r.body?.exists === 'boolean' ? r.body : 'failed');
  }, []);
  useEffect(() => void load(), [load]);

  async function create() {
    if (busy) return;
    setBusy(true);
    const r = await plannerApi.createFeed();
    setBusy(false);
    if (r.ok && r.body?.url) {
      setUrl(r.body.url);
      setFeed({ exists: true });
      setNotice(undefined);
      return;
    }
    setNotice(m.feedCreateFailed);
    // A lost response may still have replaced the link.
    void load();
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    const r = await plannerApi.removeFeed();
    setBusy(false);
    setNotice(r.ok ? m.feedRemoved : m.failed);
    if (!r.ok) return;
    setUrl(undefined);
    setFeed({ exists: false });
    heading.current?.focus();
  }

  return (
    <section aria-labelledby="qm-calendar-feed" className="qm-panel qm-planner-panel">
      <h2 id="qm-calendar-feed" ref={heading} tabIndex={-1}>
        {m.feedHeading}
      </h2>
      <CalendarFeedBody
        m={m}
        locale={locale}
        feed={feed}
        url={url}
        busy={busy}
        onLoad={() => void load()}
        onCreate={() => void create()}
        onCopy={() => url && void copyText(url).then((ok) => setNotice(ok ? m.feedCopied : m.feedCopyByHand))}
        onRemove={() => void remove()}
      />
      <p role="status">{notice}</p>
    </section>
  );
}
