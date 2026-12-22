'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { examsApi, type ApiResult, type ExamResult } from './api';
import { POLL_LIMIT_MS, pollDelay } from './clock';
import { examMessages, problemText } from './messages';
import { Markdown } from './stem';

/** Results with per-step feedback; polls while any item is still being graded (api.md §2.8). */
export function ExamResultView({ locale, attemptId }: { locale: Locale; attemptId: string }) {
  const m = useSaleMessages(examMessages(locale));
  const [result, setResult] = useState<ApiResult<ExamResult>>();
  const [gaveUp, setGaveUp] = useState(false);
  const [run, setRun] = useState(0);
  const refresh = useCallback(() => (setGaveUp(false), setRun((n) => n + 1)), []);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    const poll = async (attempt: number) => {
      const loaded = await examsApi.result(attemptId);
      if (!live) return;
      setResult(loaded);
      const grading = loaded.ok ? loaded.body.gradingStatus !== 'COMPLETE' : loaded.problem.status === 0 || loaded.problem.status >= 500;
      if (!grading) return;
      if (Date.now() - started + pollDelay(attempt) > POLL_LIMIT_MS) return setGaveUp(true);
      timer = setTimeout(() => void poll(attempt + 1), pollDelay(attempt));
    };
    void poll(0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [attemptId, run]);

  const back = (
    <p>
      <a href={`/${locale}/exams`}>{m.backToExams}</a>
    </p>
  );
  if (result === undefined) return <p role="status">{m.loading}</p>;
  if (!result.ok && result.problem.status === 401) return <SignInPrompt locale={locale} />;
  if (!result.ok) {
    const notSubmitted = result.problem.status === 409;
    return (
      <>
        {back}
        <div role="alert" className="qm-notice">
          <p>{notSubmitted ? m.notSubmitted : problemText(m, locale, result.problem)}</p>
          {notSubmitted ? <a href={`/${locale}/exams/${encodeURIComponent(attemptId)}`}>{m.backToExam}</a> : null}
          {gaveUp ? (
            <button type="button" onClick={refresh}>
              {m.refresh}
            </button>
          ) : null}
        </div>
      </>
    );
  }
  const r = result.body;
  return (
    <>
      {back}
      {r.score !== undefined && r.maxScore !== undefined ? <p className="qm-exam-total">{m.total(r.score, r.maxScore)}</p> : null}
      {r.passed === undefined ? null : <p>{r.passed ? m.passed : m.failed}</p>}
      {r.gradingStatus === 'COMPLETE' ? null : (
        <div role="status" className="qm-notice">
          <p>{gaveUp ? m.gradingGaveUp : m.stillGrading}</p>
          {gaveUp ? (
            <button type="button" onClick={refresh}>
              {m.refresh}
            </button>
          ) : null}
        </div>
      )}
      <ol className="qm-exam-questions">
        {r.items.map((item, i) => (
          <li key={item.questionId}>
            <h2>{m.question(i + 1, r.items.length)}</h2>
            <p>
              <strong>{m.status[item.status]}</strong>
              {item.score !== undefined && item.maxScore !== undefined ? ` · ${m.points(item.score, item.maxScore)}` : null}
            </p>
            {item.feedback ? <Markdown text={item.feedback} /> : null}
            {item.steps && item.steps.length > 0 ? (
              <table>
                <caption>{m.steps}</caption>
                <tbody>
                  {item.steps.map((s, j) => (
                    <tr key={j}>
                      <th scope="row">
                        <Markdown text={s.step} />
                      </th>
                      <td>{m.points(s.awarded, s.maxScore)}</td>
                      <td>{s.comment ? <Markdown text={s.comment} /> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </li>
        ))}
      </ol>
    </>
  );
}
