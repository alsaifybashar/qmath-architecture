'use client';

import { useEffect, useState } from 'react';
import { useSaleMessages, useShown } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { examsApi, forgetKeyOn, idempotencyKey, type ApiResult, type ExamTemplate } from './api';
import { ExamHistory } from './history';
import { examMessages, problemText } from './messages';

export function ExamTemplates({ locale }: { locale: Locale }) {
  const m = useSaleMessages(examMessages(locale));
  const [templates, setTemplates] = useState<ApiResult<{ items: ExamTemplate[] }>>();
  const [starting, setStarting] = useState<string>();
  const [error, setError] = useState<string>();
  // With billing off (free launch) nothing is for sale, so no Premium badge.
  const billing = useShown('billing');
  const load = () => void examsApi.templates().then(setTemplates);
  useEffect(load, []);
  // Back from a started exam can restore this page as it was left: "Starting…", and without that exam in the list.
  useEffect(() => {
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);

  async function start({ templateId, title, durationSec }: ExamTemplate) {
    if (!window.confirm(m.confirmStart(title, Math.round(durationSec / 60)))) return;
    setStarting(templateId);
    setError(undefined);
    const started = await examsApi.start(templateId, idempotencyKey(`start:${templateId}`));
    if (started.ok) {
      sessionStorage.removeItem(`qm:idem:start:${templateId}`);
      window.location.assign(`/${locale}/exams/${encodeURIComponent(started.body.attemptId)}`);
      return;
    }
    forgetKeyOn(`start:${templateId}`, started.problem);
    setStarting(undefined);
    setError(problemText(m, locale, started.problem));
  }

  if (templates === undefined) return <p role="status">{m.loading}</p>;
  if (!templates.ok && templates.problem.status === 401) return <SignInPrompt locale={locale} />;
  const items = templates.ok ? templates.body.items : [];
  return (
    <>
      <ExamHistory locale={locale} titles={new Map(items.map((t) => [t.templateId, t.title]))} m={m} />
      {templates.ok ? null : (
        <div role="alert" className="qm-notice">
          <p>{problemText(m, locale, templates.problem)}</p>
          <button type="button" onClick={load}>
            {m.retry}
          </button>
        </div>
      )}
      {templates.ok && items.length === 0 ? <p>{m.noTemplates}</p> : null}
      {error === undefined ? null : (
        <div role="alert" className="qm-notice">
          <p>{error}</p>
        </div>
      )}
      <ul className="qm-exam-list">
        {items.map((t) => (
          <li key={t.templateId} className="qm-card">
            <h2>{t.title}</h2>
            <p>
              {[m.minutes(Math.round(t.durationSec / 60)), m.questions(t.questionCount), ...(t.passRatio === undefined ? [] : [m.passMark(Math.round(t.passRatio * 100))])].join(' · ')}
              {t.premium && billing ? <span className="qm-badge"> {m.premium}</span> : null}
            </p>
            <button type="button" className="qm-button" onClick={() => void start(t)} disabled={starting !== undefined}>
              {starting === t.templateId ? m.starting : m.start}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
