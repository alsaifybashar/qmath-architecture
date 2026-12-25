import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ExamPage, ExamQuestion } from './api';
import { examMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/sv/exams' }));
const { Attempts } = await import('./history');
const { AnswerInput } = await import('./attempt');

const m = examMessages('sv');

describe('Attempts', () => {
  const items: ExamPage['items'] = [
    { attemptId: 'A2', templateId: 'T1', status: 'ACTIVE', startedAt: '2026-12-24T10:00:00Z' },
    { attemptId: 'A1', templateId: 'gone', status: 'SUBMITTED', startedAt: '2026-12-23T10:00:00Z' },
  ];
  const [running = '', submitted = ''] = renderToStaticMarkup(<Attempts items={items} titles={new Map([['T1', 'Gränsvärden']])} locale="sv" m={m} />).split('</li>');

  it('continues a running attempt', () => {
    expect(running).toContain('<strong>Gränsvärden</strong>');
    expect(running).toContain('href="/sv/exams/A2"');
    expect(running).toContain('>Fortsätt</a>');
  });

  it('links a submitted attempt to its result, also when its exam is no longer listed', () => {
    expect(submitted).toContain('<strong>Prov</strong>');
    expect(submitted).toContain('href="/sv/exams/A1/result"');
    expect(submitted).toContain('>Se resultat</a>');
  });
});

describe('AnswerInput', () => {
  const q: ExamQuestion = { questionId: 'Q', type: 'numeric', stem: '', maxScore: 1 };
  const render = (note?: string, rejected = false) => renderToStaticMarkup(<AnswerInput q={q} draft={{ text: '1/3' }} onChange={() => {}} rejected={rejected} note={note} m={m} />);

  it('ties the note to the field, and shows none otherwise', () => {
    expect(render(m.unreadable)).toMatch(/aria-invalid="true" aria-describedby="answer-Q-error"/);
    expect(render(m.unreadable)).toContain(`id="answer-Q-error" class="qm-exam-problem"> ${m.unreadable}`);
    expect(render(m.earlierCounts, true)).toContain(`role="alert" class="qm-exam-problem">${m.rejected} ${m.earlierCounts}`);
    expect(render()).toContain('aria-invalid="false"');
    expect(render()).not.toContain('answer-Q-error');
  });
});
