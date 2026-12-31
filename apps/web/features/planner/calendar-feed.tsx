'use client';

import { useEffect, useRef, useState } from 'react';
import type { Locale } from '../../i18n/config';
import { copyText, plannerApi } from './api';
import { NO_FEED, createLink, loadFeed, removeLink, type FeedPanel } from './feed-actions';
import type { PlannerMessages } from './messages';

interface BodyProps {
  m: PlannerMessages;
  locale: Locale;
  panel: FeedPanel;
  onLoad: () => void;
  onCreate: () => void;
  onCopy: () => void;
  onHide: () => void;
  onRemove: () => void;
}

export function CalendarFeedBody({ m, locale, panel: { feed, url, busy }, onLoad, onCreate, onCopy, onHide, onRemove }: BodyProps) {
  if (feed === undefined) return null;
  const remove = (
    <button type="button" className="qm-button-quiet" aria-disabled={busy} onClick={onRemove}>
      {m.feedRemove}
    </button>
  );
  if (url !== undefined) {
    return (
      <>
        <p id="qm-feed-warning">
          <strong>{m.feedOnce}</strong> {m.feedPrivate}
        </p>
        <label className="qm-planner-feed-url">
          {m.feedLabel}
          <input readOnly autoFocus autoComplete="off" spellCheck={false} aria-describedby="qm-feed-warning" value={url} onFocus={(e) => e.target.select()} />
        </label>
        <div className="qm-actions">
          <button type="button" className="qm-button" onClick={onCopy}>
            {m.feedCopy}
          </button>
          <button type="button" className="qm-button-quiet" onClick={onHide}>
            {m.feedHide}
          </button>
          {remove}
        </div>
      </>
    );
  }
  if (feed === 'failed') {
    return (
      <button type="button" aria-disabled={busy} onClick={onLoad}>
        {m.retry}
      </button>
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
  const [panel, setPanel] = useState(NO_FEED);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => void loadFeed(NO_FEED, setPanel, plannerApi), []);

  // The pressed button may be gone afterwards, so the keyboard focus moves to the heading.
  const focusAfter = (action: Promise<void>) => void action.then(() => heading.current?.focus());

  return (
    <section aria-labelledby="qm-calendar-feed" className="qm-card">
      <h2 id="qm-calendar-feed" ref={heading} tabIndex={-1}>
        {m.feedHeading}
      </h2>
      <CalendarFeedBody
        m={m}
        locale={locale}
        panel={panel}
        onLoad={() => focusAfter(loadFeed(panel, setPanel, plannerApi))}
        onCreate={() => void createLink(panel, setPanel, plannerApi)}
        onCopy={() => panel.url && void copyText(panel.url).then((ok) => setPanel((p) => ({ ...p, notice: ok ? 'feedCopied' : 'feedCopyByHand' })))}
        onHide={() => {
          setPanel({ ...panel, url: undefined, notice: undefined });
          heading.current?.focus();
        }}
        onRemove={() => focusAfter(removeLink(panel, setPanel, plannerApi))}
      />
      <p role="status">{panel.notice ? m[panel.notice] : null}</p>
    </section>
  );
}
