import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ExamQuestion } from './api';
import { examMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/exams/A' }));
const { AnswerInput } = await import('./attempt');

const m = examMessages('en');
const render = (type: ExamQuestion['type'], text = '', props: { note?: string; announceNote?: boolean } = {}) =>
  renderToStaticMarkup(<AnswerInput q={{ questionId: 'Q', type, stem: '', maxScore: 1 }} draft={{ text }} onChange={() => undefined} rejected={false} m={m} {...props} />);

describe('AnswerInput', () => {
  it.each([['numeric', 2], ['symbolic', 1]] as const)('lets a phone neither change nor limit what is typed in a %s answer', (type, fields) => {
    const html = render(type);
    for (const attribute of ['autoCapitalize="none"', 'autoCorrect="off"', 'spellCheck="false"']) {
      expect(html.toLowerCase().split(attribute.toLowerCase())).toHaveLength(fields + 1);
    }
    expect(html.toLowerCase()).not.toContain('inputmode');
  });

  it('leaves the keyboard help on for free text', () => {
    expect(render('aiGraded').toLowerCase()).not.toMatch(/autocapitalize|autocorrect|spellcheck/);
  });

  it('says how a comma or a space in a number is read', () => {
    expect(render('numeric', '7 000')).toContain('Read as 7000');
    expect(render('numeric', '1,000')).toContain('Read as 1<');
    expect(render('numeric', '7 00')).not.toContain('Read as');
  });

  it('ties a note to the field, and announces it only when asked to', () => {
    const html = render('numeric', '14/2', { note: 'Why' });
    expect(html).toMatch(/aria-invalid="true" aria-describedby="answer-Q-help answer-Q-error"/);
    expect(html).not.toContain('role="alert"');
    expect(render('numeric', '14/2', { note: 'Why', announceNote: true })).toContain('<span id="answer-Q-error" role="alert"');
  });
});
