import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ExamPage, ExamQuestion } from './api';
import { examMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/sv/exams' }));
const { Attempts } = await import('./history');
const { AnswerInput } = await import('./attempt');
const { UnsentView } = await import('./result');

const m = examMessages('sv');

describe('Attempts', () => {
  const items: ExamPage['items'] = [
    { attemptId: 'A2', templateId: 'T1', status: 'ACTIVE', startedAt: '2026-12-24T10:00:00Z' },
    { attemptId: 'A1', templateId: 'gone', status: 'SUBMITTED', startedAt: '2026-12-23T10:00:00Z' },
    { attemptId: 'A0', templateId: 'T1', mode: 'adaptive', status: 'SUBMITTED', startedAt: '2026-12-22T10:00:00Z' },
  ];
  const [running = '', submitted = '', practice = ''] = renderToStaticMarkup(<Attempts items={items} titles={new Map([['T1', 'Gränsvärden']])} locale="sv" m={m} />).split('</li>');

  it('continues a running attempt', () => {
    expect(running).toContain('<strong>Gränsvärden</strong>');
    expect(running).toContain('href="/sv/exams/A2"');
    expect(running).toContain('>Fortsätt</a>');
  });

  it('marks a practice attempt as practice, and a normal one not', () => {
    expect(practice).toContain('Övning</span>');
    expect(practice).toMatch(/aria-label="Se resultat: Gränsvärden, Övning, /);
    expect(running + submitted).not.toContain('Övning');
  });

  it('links a submitted attempt to its result, also when its exam is no longer listed', () => {
    expect(submitted).toContain('<strong>Prov</strong>');
    expect(submitted).toContain('href="/sv/exams/A1/result"');
    expect(submitted).toContain('>Se resultat</a>');
  });
});

describe('UnsentView', () => {
  const items = [{ questionId: 'Q1', status: 'GRADED' as const }, { questionId: 'Q2', status: 'GRADED' as const }, { questionId: 'Q3', status: 'GRADED' as const }];
  const render = (unsent: Record<string, { text: string; unit?: string }>) => renderToStaticMarkup(<UnsentView items={items} unsent={unsent} onClear={() => {}} m={m} />);

  it('shows what never reached the server, by question number', () => {
    const html = render({ Q2: { text: '1/3', unit: 'm' }, Q3: { text: '' } });
    expect(html).toContain(m.unsentLead);
    expect(html).not.toContain('Fråga 1');
    expect(html).toContain('Fråga 2: <span class="qm-exam-written">1/3 m</span>');
    expect(html).toContain('Fråga 3: <span class="qm-exam-written">tömt</span>');
  });

  it('shows nothing when everything was saved', () => {
    expect(render({})).toBe('');
  });
});

describe('AnswerInput', () => {
  const q: ExamQuestion = { questionId: 'Q', type: 'numeric', stem: '', maxScore: 1 };
  const render = (note?: string, rejected = false, text = '1/3') => renderToStaticMarkup(<AnswerInput q={q} draft={{ text }} onChange={() => {}} rejected={rejected} note={note} m={m} />);

  it('ties the note to the field, and shows none otherwise', () => {
    expect(render(m.unreadable)).toMatch(/aria-invalid="true" aria-describedby="answer-Q-help answer-Q-error"/);
    expect(render(m.unreadable)).toContain(`id="answer-Q-error" class="qm-exam-problem"> ${m.unreadable}`);
    expect(render(m.earlierCounts, true)).toContain(`role="alert" class="qm-exam-problem">${m.rejected} ${m.earlierCounts}`);
    expect(render(m.unreadable)).toContain('id="answer-Q-unit" type="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck="false" placeholder=" " aria-describedby="answer-Q-error"');
    expect(render()).toContain('aria-invalid="false" aria-describedby="answer-Q-help"');
    expect(render()).toContain(`id="answer-Q-help" class="qm-exam-help">${m.typing.numeric}`);
    expect(render()).not.toContain('answer-Q-error');
  });

  it('shows how a comma was read, and only then', () => {
    expect(render(undefined, false, '1,000')).toContain('Läses som 1<');
    expect(render(undefined, false, '-2,50')).toContain('Läses som -2,5<');
    for (const text of ['2.5', '1,000,000', '']) expect(render(undefined, false, text)).not.toContain('Läses som');
  });
});
