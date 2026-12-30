'use client';

import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { Locale } from '../../i18n/config';
import { examsApi, type ExamPage } from './api';
import type { ExamMessages } from './messages';
import { focusContent } from './state-screen';

/**
 * The student's attempts, newest first. An attempt whose time ran out is listed as ACTIVE until the auto-submit job
 * reaches it; opening it submits it and leads on to the result, so "Continue" is safe for it too.
 */
export function Attempts({ items, titles, locale, m, ref }: { ref?: Ref<HTMLUListElement>; items: ExamPage['items']; titles: ReadonlyMap<string, string>; locale: Locale; m: ExamMessages }) {
  const when = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <ul ref={ref}>
      {items.map((a) => {
        const title = titles.get(a.templateId) ?? m.unlistedExam;
        const started = m.startedAt(when.format(new Date(a.startedAt)));
        const label = a.status === 'ACTIVE' ? m.continueExam : m.seeResult;
        return (
          <li key={a.attemptId}>
            <strong>{title}</strong>
            {a.status === 'ACTIVE' ? <span className="qm-exam-practice">{m.inProgress}</span> : null}
            {a.mode === 'adaptive' ? <span className="qm-exam-practice">{m.practiceLabel}</span> : null}
            <time dateTime={a.startedAt}>{started}</time>
            <a className={a.status === 'ACTIVE' ? 'qm-button' : undefined} href={`/${locale}/exams/${encodeURIComponent(a.attemptId)}${a.status === 'ACTIVE' ? '' : '/result'}`} aria-label={`${label}: ${title}, ${a.mode === 'adaptive' ? `${m.practiceLabel}, ` : ''}${started}`}>
              {label}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** The place on the page for a running attempt, above what stands before the exams. */
export const RUNNING = 'qm-exam-running';

/**
 * "Your exams", below the exams on offer (`children`). A running attempt stands at the top of the page instead (`RUNNING`): its
 * clock is ticking. Rendered from here, so it goes with the exams in maintenance and needs no second request. Loads on its own, so a failure here never stops a student from starting an exam.
 */
export function ExamHistory({ locale, titles, m, children }: { locale: Locale; titles: ReadonlyMap<string, string>; m: ExamMessages; children?: ReactNode }) {
  const [items, setItems] = useState<ExamPage['items']>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [shown, setShown] = useState(0);

  const list = useRef<HTMLUListElement>(null);
  // The first row a click added: the focus goes there, because the button can disappear with the last page.
  const added = useRef<number>(undefined);
  useEffect(() => {
    if (added.current === undefined) return;
    const rows = list.current?.children;
    const row = rows?.[added.current] ?? rows?.[rows.length - 1];
    if (row) row.querySelector('a')?.focus();
    // No finished exam and no further page: the whole section is gone.
    else if (!cursor) focusContent();
  }, [items, cursor]);

  async function load(after?: string) {
    setLoading(true);
    setShown(0);
    const page = await examsApi.attempts(after);
    setLoading(false);
    setFailed(!page.ok);
    if (!page.ok) return;
    setItems((earlier) => (after ? [...earlier, ...page.body.items] : page.body.items));
    if (added.current !== undefined) setShown(page.body.items.filter((a) => a.status !== 'ACTIVE').length);
    setCursor(page.body.nextCursor);
  }
  useEffect(() => {
    void load();
  }, []);

  const running = items.filter((a) => a.status === 'ACTIVE');
  const past = items.filter((a) => a.status !== 'ACTIVE');
  const history = (
    <section className="qm-card qm-exam-history" aria-labelledby="your-exams">
      <h2 id="your-exams">{m.yourExams}</h2>
      <Attempts ref={list} items={past} titles={titles} locale={locale} m={m} />
      <p role="status">{loading ? m.loading : failed ? m.historyFailed : shown > 0 ? m.moreShown(shown) : null}</p>
      {failed || cursor ? (
        <button
          type="button"
          aria-disabled={loading}
          onClick={() => {
            if (loading) return;
            added.current = past.length;
            void load(cursor ?? undefined);
          }}
        >
          {failed ? m.retry : m.more}
        </button>
      ) : null}
    </section>
  );
  const clock =
    running.length > 0 ? (
      <div className="qm-card qm-exam-running">
        <Attempts items={running} titles={titles} locale={locale} m={m} />
      </div>
    ) : null;
  const top = clock && document.getElementById(RUNNING);
  return (
    <>
      {top ? createPortal(clock, top) : clock}
      {children}
      {past.length > 0 || cursor || failed ? history : null}
    </>
  );
}
