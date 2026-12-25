'use client';

import { useEffect, useState } from 'react';
import type { Locale } from '../../i18n/config';
import { examsApi, type ExamPage } from './api';
import type { ExamMessages } from './messages';

/**
 * The student's attempts, newest first. An attempt whose time ran out is listed as ACTIVE until the auto-submit job
 * reaches it; opening it submits it and leads on to the result, so "Continue" is safe for it too.
 */
export function Attempts({ items, titles, locale, m }: { items: ExamPage['items']; titles: ReadonlyMap<string, string>; locale: Locale; m: ExamMessages }) {
  const when = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <ul>
      {items.map((a) => {
        const title = titles.get(a.templateId) ?? m.unlistedExam;
        const started = m.startedAt(when.format(new Date(a.startedAt)));
        const label = a.status === 'ACTIVE' ? m.continueExam : m.seeResult;
        return (
          <li key={a.attemptId}>
            <strong>{title}</strong>
            <time dateTime={a.startedAt}>{started}</time>
            <a href={`/${locale}/exams/${encodeURIComponent(a.attemptId)}${a.status === 'ACTIVE' ? '' : '/result'}`} aria-label={`${label}: ${title}, ${started}`}>
              {label}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** "Your exams": loads on its own, so a failure here never stops a student from starting an exam. */
export function ExamHistory({ locale, titles, m }: { locale: Locale; titles: ReadonlyMap<string, string>; m: ExamMessages }) {
  const [items, setItems] = useState<ExamPage['items']>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  async function load(after?: string) {
    setLoading(true);
    const page = await examsApi.attempts(after);
    setLoading(false);
    setFailed(!page.ok);
    if (!page.ok) return;
    setItems((list) => (after ? [...list, ...page.body.items] : page.body.items));
    setCursor(page.body.nextCursor);
  }
  useEffect(() => {
    void load();
  }, []);

  if (items.length === 0 && !failed) return null;
  return (
    <section className="qm-panel qm-exam-history" aria-labelledby="your-exams">
      <h2 id="your-exams">{m.yourExams}</h2>
      <Attempts items={items} titles={titles} locale={locale} m={m} />
      <p role="status">{failed ? m.historyFailed : null}</p>
      {failed || cursor ? (
        <button type="button" disabled={loading} onClick={() => void load(cursor ?? undefined)}>
          {failed ? m.retry : m.more}
        </button>
      ) : null}
    </section>
  );
}
