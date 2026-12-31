import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { editorMessagesFor } from './editor-messages';
import { ChecksPanel, PathPanel } from './editor-panels';
import { QuestionPreview, type PreviewQuestion } from './editor-preview';

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('./actions', () => ({ saveDraft: vi.fn(), saveQuestion: vi.fn(), saveTemplate: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const em = editorMessagesFor('en');
const q: PreviewQuestion = { type: 'mc', stemEn: 'Pick $x$', stemSv: '', answerKey: 'B', rule: '', typicalErrors: [], options: 'A\nB', tolerance: '', units: '', hints: [{ en: 'Think', sv: '' }], solutionEn: 'Because', solutionSv: '' };

describe('PathPanel', () => {
  it('marks the current step and says when students see it', () => {
    const html = renderToStaticMarkup(<PathPanel state="approved" em={em} />);
    expect(html).toContain('aria-current="step"');
    expect(html).toMatch(/Approved<\/span><span class="qa-muted">You are here/);
    expect(html).toContain('about 5 minutes');
  });
  it('marks no step current for an unpublished item', () => {
    expect(renderToStaticMarkup(<PathPanel state="unpublished" em={em} />)).not.toContain('aria-current');
  });
});

describe('ChecksPanel', () => {
  it('gives each check an icon and a word, and a note when something blocks', () => {
    const html = renderToStaticMarkup(<ChecksPanel checks={[{ id: 'body', level: 'bad' }, { id: 'solution', level: 'warn', langs: ['sv'] }]} em={em} names={{ en: 'English', sv: 'Swedish' }} />);
    expect(html).toContain('Fix this');
    expect(html).toContain('Look at this');
    expect(html).toContain('No solution in Swedish');
    expect(html).toContain(em.blockedNote);
  });
});

describe('QuestionPreview', () => {
  it('shows both languages, marks what is missing and keeps the answer key apart as admin only', () => {
    const html = renderToStaticMarkup(<QuestionPreview q={q} em={em} title="Preview" />);
    expect(html).toContain('Admin only');
    expect(html).toMatch(/qe-admin[\s\S]*<code>B<\/code>/);
    expect(html.indexOf('qe-admin')).toBeGreaterThan(html.lastIndexOf('lang="sv"'));
    expect(html).toContain('Think');
    expect(html.match(/qe-missing/g)?.length).toBe(2);
  });
  it('shows the rule, a matrix key as maths and each typical error with its texts, all in the admin-only box', () => {
    const html = renderToStaticMarkup(
      <QuestionPreview q={{ ...q, type: 'symbolic', answerKey: '1;2|3;4', rule: 'matrix', typicalErrors: [{ answer: '7;2|3;4', en: 'Look at $x$', sv: 'Se på $x$' }] }} em={em} title="P" />,
    );
    const [student = '', admin = ''] = html.split('qe-admin"');
    expect(admin).toContain('<code>matrix</code>');
    expect(admin.match(/<mtable/g)).toHaveLength(2);
    expect(admin).toMatch(/lang="en">[\s\S]*Look at[\s\S]*lang="sv">[\s\S]*Se på/);
    expect(student).not.toMatch(/Look at|mtable|Answer rule/);
  });
  it('shows an empty answer key as missing', () => {
    expect(renderToStaticMarkup(<QuestionPreview q={{ ...q, answerKey: '' }} em={em} title="P" />)).toMatch(/qe-admin[\s\S]*qe-missing/);
  });
});

describe('Editor', () => {
  it('puts language, Save draft and the one main action in the header, with checks and preview beside the text', async () => {
    const { Editor } = await import('./editor');
    const { cmsMessages } = await import('./messages');
    const m = await cmsMessages();
    const html = renderToStaticMarkup(
      <Editor itemId="01JTESTCMS00000000000000A1" initial={{ locale: 'sv', body: 'Pris $5 kr', widgets: '', tutorMode: '', changeNote: '' }} m={m} em={em} chrome={{ crumb: 'c', title: 't', badge: 'b', savedNote: 'saved', submit: <button>Submit for review</button>, aside: null, notices: null, saved: ['sv'] }} />,
    );
    expect(html).toMatch(/aria-pressed="true"[^>]*>Swedish/);
    expect(html).toContain('form="qe-draft"');
    expect(html).toContain('qe-primary');
    expect(html).toContain('No version in English yet');
    expect(html).toContain('1 dollar sign(s) will show as plain text');
    expect(html).toContain('Change note');
    expect(html).toContain('aria-pressed="false"');
  });
});
