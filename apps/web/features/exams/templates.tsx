'use client';

import { useEffect, useState } from 'react';
import { useSaleMessages, useShown } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { Contained } from '../exercises/contained';
import { Readiness } from '../readiness/readiness';
import { examsApi, forgetKeyOn, idempotencyKey, rememberNormalDraw, type ApiResult, type ExamTemplate } from './api';
import { ExamHistory } from './history';
import { examMessages, problemText } from './messages';
import { focusContent, StateScreen } from './state-screen';
import { useReloadOnRestore } from './use-reload-on-restore';

export function ExamTemplates({ locale }: { locale: Locale }) {
  const m = useSaleMessages(examMessages(locale));
  const [templates, setTemplates] = useState<ApiResult<{ items: ExamTemplate[] }>>();
  const [starting, setStarting] = useState<string>();
  const [error, setError] = useState<string>();
  // With billing off (free launch) nothing is for sale, so no Premium badge.
  const billing = useShown('billing');
  const load = () => void examsApi.templates().then(setTemplates);
  useEffect(load, []);
  useReloadOnRestore();

  async function retry() {
    const again = await examsApi.templates();
    if (again.ok || again.problem.status === 401) focusContent();
    setTemplates(again);
  }

  async function start({ templateId, title, durationSec }: ExamTemplate, mode: 'timed' | 'adaptive' = 'timed') {
    if (starting !== undefined) return;
    const minutes = Math.round(durationSec / 60);
    if (!window.confirm(mode === 'adaptive' ? m.confirmPractice(title, minutes) : m.confirmStart(title, minutes))) return;
    const scope = mode === 'adaptive' ? `practice:${templateId}` : `start:${templateId}`;
    setStarting(`${mode}:${templateId}`);
    setError(undefined);
    const started = await examsApi.start(templateId, idempotencyKey(scope), mode);
    if (started.ok) {
      sessionStorage.removeItem(`qm:idem:${scope}`);
      if (started.body.weakTopicsUnavailable) rememberNormalDraw(started.body.attemptId);
      window.location.assign(`/${locale}/exams/${encodeURIComponent(started.body.attemptId)}`);
      return;
    }
    forgetKeyOn(scope, started.problem);
    setStarting(undefined);
    setError(problemText(m, locale, started.problem));
  }

  if (templates === undefined) return <p role="status">{m.loading}</p>;
  if (!templates.ok && templates.problem.status === 401) return <SignInPrompt locale={locale} page />;
  const items = templates.ok ? templates.body.items : [];
  return (
    <ExamHistory locale={locale} titles={new Map(items.map((t) => [t.templateId, t.title]))} m={m}>
      <Contained fallback={null}>
        <Readiness locale={locale} />
      </Contained>
      {templates.ok ? null : (
        <StateScreen role="alert" pose="sad" text={problemText(m, locale, templates.problem)}>
          <button type="button" className="qm-button" onClick={() => void retry()}>
            {m.retry}
          </button>
        </StateScreen>
      )}
      {templates.ok && items.length === 0 ? <StateScreen text={m.noTemplates} /> : null}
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
            <div className="qm-actions">
              <button type="button" className="qm-button" onClick={() => void start(t)} aria-disabled={starting !== undefined}>
                {starting === `timed:${t.templateId}` ? m.starting : m.start}
              </button>
              <button type="button" className="qm-button qm-button-secondary" onClick={() => void start(t, 'adaptive')} aria-disabled={starting !== undefined}>
                {starting === `adaptive:${t.templateId}` ? m.starting : m.practice}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </ExamHistory>
  );
}
