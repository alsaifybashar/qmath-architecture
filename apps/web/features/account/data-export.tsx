'use client';

import { useActionState, useEffect, useState } from 'react';
import type { Locale } from '../../i18n/config';
import { requestDataExport, type ExportRequestState } from './actions';
import { downloadLink, isWorking, pollExport, pollOutcome, signInAgainPath, type ExportItem } from './exports';
import type { AccountMessages } from './messages';

type Messages = Pick<
  AccountMessages,
  | 'exportRequest'
  | 'exportListHeading'
  | 'exportNone'
  | 'exportRequestedAt'
  | 'exportStatus'
  | 'exportStillWorking'
  | 'exportRefresh'
  | 'exportDownload'
  | 'exportAvailableUntil'
  | 'exportDownloadFailed'
  | 'exportListUnavailable'
  | 'results'
>;

/** Strips the download URL: the list keeps states only, and every download asks the per-export GET for a fresh link. */
const stateOf = ({ downloadUrl: _, ...item }: ExportItem): ExportItem => item;

/**
 * The "Download my data" section (GDPR Art. 15): request, then pending/processing polled per api.md §2.8, ready with a
 * download that fetches a fresh 15-minute URL, expired and failed. `initial` is the newest page of GET /me/exports.
 */
export function DataExport({
  locale,
  timeZone,
  initial,
  listFailed,
  m,
}: {
  locale: Locale;
  /** The profile's time zone, so the server and the browser render the same dates. */
  timeZone: string;
  initial: ExportItem[];
  listFailed: boolean;
  m: Messages;
}) {
  const [items, setItems] = useState(initial);
  const [stuck, setStuck] = useState<ReadonlySet<string>>(new Set());
  // Exports whose poll got a definite refusal (4xx): not polled again on this page.
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());
  const [downloadFailed, setDownloadFailed] = useState<string>();
  const [state, formAction, pending] = useActionState<ExportRequestState, FormData>(requestDataExport, {});
  const date = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(value));
  const replace = (item: ExportItem) => setItems((all) => all.map((i) => (i.exportRequestId === item.exportRequestId ? stateOf(item) : i)));

  const requested = state.exportRequestId;
  useEffect(() => {
    if (requested === undefined) return;
    setItems((all) =>
      all.some((i) => i.exportRequestId === requested)
        ? all
        : [{ exportRequestId: requested, status: 'PENDING', requestedAt: new Date().toISOString() }, ...all],
    );
  }, [requested]);

  const working = items
    .filter((i) => isWorking(i.status) && !stuck.has(i.exportRequestId) && !refused.has(i.exportRequestId))
    .map((i) => i.exportRequestId)
    .join(',');
  useEffect(() => {
    if (working === '') return;
    const controller = new AbortController();
    for (const id of working.split(',')) {
      void pollExport(id, controller.signal).then((polled) => {
        if (controller.signal.aborted) return;
        const outcome = pollOutcome(polled);
        if (outcome.kind === 'item') replace(outcome.item);
        else if (outcome.kind === 'stuck') setStuck((s) => new Set(s).add(id));
        else if (outcome.kind === 'signIn') window.location.assign(signInAgainPath(locale, outcome.reauth));
        else setRefused((s) => new Set(s).add(id));
      });
    }
    return () => controller.abort();
  }, [working, locale]);

  async function download(id: string) {
    setDownloadFailed(undefined);
    const link = await downloadLink(id);
    if ('url' in link) window.location.assign(link.url);
    else if ('item' in link) replace(link.item);
    else if ('signIn' in link) window.location.assign(signInAgainPath(locale, link.reauth));
    else setDownloadFailed(id);
  }

  const { result } = state;
  return (
    <>
      <form action={formAction} className="qm-form" onSubmit={(e) => pending && e.preventDefault()}>
        <input type="hidden" name="locale" value={locale} />
        <button type="submit" aria-disabled={pending}>
          {m.exportRequest}
        </button>
        {result === undefined ? null : <p role={result === 'exportRequested' ? 'status' : 'alert'}>{m.results[result]}</p>}
      </form>

      <h3 id="exports-list-heading">{m.exportListHeading}</h3>
      {listFailed || refused.size > 0 ? <p role="status">{m.exportListUnavailable}</p> : null}
      {items.length === 0 && !listFailed ? <p>{m.exportNone}</p> : null}
      <ul className="qm-export-list" aria-labelledby="exports-list-heading" aria-live="polite">
        {items.map((item) => {
          const id = item.exportRequestId;
          return (
            <li key={id}>
              <span id={`export-${id}`}>{m.exportRequestedAt.replace('{date}', date(item.requestedAt))}</span>: {m.exportStatus[item.status]}
              {isWorking(item.status) && stuck.has(id) ? (
                <>
                  {' '}
                  {m.exportStillWorking}{' '}
                  <button type="button" onClick={() => setStuck((s) => new Set([...s].filter((x) => x !== id)))}>
                    {m.exportRefresh}
                  </button>
                </>
              ) : null}
              {item.status === 'READY' ? (
                <>
                  {item.expiresAt === undefined ? null : <> ({m.exportAvailableUntil.replace('{date}', date(item.expiresAt))})</>}{' '}
                  <button type="button" aria-describedby={`export-${id}`} onClick={() => void download(id)}>
                    {m.exportDownload}
                  </button>
                  {downloadFailed === id ? <span role="alert"> {m.exportDownloadFailed}</span> : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}
