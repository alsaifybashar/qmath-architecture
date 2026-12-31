import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ID = '01JTESTCMS00000000000000A1';
const paths: string[] = [];
let locale = 'en';
let found: unknown;
let course: unknown;

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': locale }) }));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('./actions', () => ({ attachItem: vi.fn(), saveTemplate: vi.fn(), saveDraft: vi.fn(), saveQuestion: vi.fn() }));
vi.mock('../ops/admin-call', () => ({
  requireSection: async () => ({ admin: { adminId: 'A', groups: ['cms-editor'] }, title: 'Content' }),
  callAdmin: async (_h: unknown, path: string) => {
    paths.push(path);
    if (path.startsWith('/cms/courses/')) return course;
    return path.startsWith('/cms/question-bank/') ? found : { ok: true, body: { items: [], nextCursor: null } };
  },
}));
vi.mock('../../app/api/admin/v1/cms/courses/[courseId]/route', () => ({ GET: vi.fn() }));
vi.mock('../../app/api/admin/v1/cms/question-bank/route', () => ({ GET: vi.fn() }));
vi.mock('../../app/api/admin/v1/cms/question-bank/[questionId]/route', () => ({ GET: vi.fn() }));
vi.mock('../ops/ops.css', () => ({}));
vi.mock('./cms.css', () => ({}));
vi.mock('katex/dist/katex.min.css', () => ({}));

const { default: QuestionsPage } = await import('../../app/(app)/(console)/content/questions/page');
const { SaveError } = await import('./editor');
const { cmsMessages } = await import('./messages');
const render = async (q: Record<string, string>) => renderToStaticMarkup(await QuestionsPage({ searchParams: Promise.resolve(q) }));

beforeEach(() => {
  paths.length = 0;
  locale = 'en';
});

describe('questions page', () => {
  it('opens a question by ID although it is not on the page of the list', async () => {
    found = { ok: true, body: { questionId: ID, version: 3, type: 'numeric', stem: { en: 'Old one', sv: 'Gammal' }, answerKey: 4, items: [] } };
    const html = await render({ edit: ID });
    expect(paths).toEqual(['/cms/question-bank', `/cms/question-bank/${ID}`]);
    expect(html).toContain(`name="questionId" value="${ID}"`);
    expect(html).toContain('>Old one</textarea>');
  });

  it('shows the hints of the question with their previews, open only when there are some', async () => {
    const question = { questionId: ID, version: 3, type: 'numeric', stem: { en: 'a', sv: 'a' }, answerKey: 4, items: [] };
    found = { ok: true, body: question };
    const without = await render({ edit: ID });
    expect(without).toContain('<details><summary>Hints (optional)</summary>');
    expect(without.match(/name="hint(En|Sv)\d"/g)).toHaveLength(6);
    found = { ok: true, body: { ...question, hints: [{ en: 'Add **them**', sv: 'Addera' }] } };
    const html = await render({ edit: ID });
    expect(html).toContain('<details open=""><summary>Hints (optional)</summary>');
    expect(html).toMatch(/name="hintSv1"[^>]*>Addera<\/textarea>/);
    expect(html).toMatch(/aria-label="Live preview: Hint 1 \(English\)"[^>]*>.*?<strong>them<\/strong>/);
  });

  it('opens the saved rule and typical errors, and offers them only for the types that have them', async () => {
    const question = { questionId: ID, version: 3, stem: { en: 'a', sv: 'a' }, items: [] };
    found = { ok: true, body: { ...question, type: 'symbolic', answerKey: 'x^2 + C', answerRule: { kind: 'antiderivative', variable: 't' }, typicalErrors: [{ answer: 'x', feedback: { en: 'Not **this**', sv: 'Inte så' } }] } };
    const html = await render({ edit: ID });
    expect(html).toMatch(/<select name="rule"[^>]*>.*<option value="antiderivative" selected="">/);
    expect(html).toMatch(/name="ruleVariable"[^>]*value="t"/);
    expect(html).toContain('<details open=""><summary>Typical errors (optional)</summary>');
    expect(html).toMatch(/name="typical1"[^>]*value="x"/);
    expect(html).toMatch(/name="typicalSv1"[^>]*>Inte så<\/textarea>/);
    expect(html).toMatch(/aria-label="Live preview: Typical error 1 \(English\)"[^>]*>.*?<strong>this<\/strong>/);
    expect(html).toContain('name="ruleShown"');
    found = { ok: true, body: { ...question, type: 'numeric', answerKey: 4 } };
    const numeric = await render({ edit: ID });
    expect(numeric).not.toContain('name="rule"');
    expect(numeric).toContain('<details><summary>Typical errors (optional)</summary>');
    found = { ok: true, body: { ...question, type: 'tf', answerKey: true } };
    const tf = await render({ edit: ID });
    expect(tf).not.toMatch(/name="rule"|name="typical1"/);
    expect(tf).toContain('name="ruleShown"');
  });

  it('offers a level only for an exercise, with the saved one chosen', async () => {
    const question = { questionId: ID, version: 3, type: 'numeric', stem: { en: 'a', sv: 'a' }, answerKey: 4, difficulty: 'hard' };
    found = { ok: true, body: { ...question, items: [{ itemId: ID, itemType: 'exercise' }] } };
    const html = await render({ edit: ID });
    expect(html).toMatch(/<select name="difficulty"[^>]*>.*<option value="hard" selected="">Hard<\/option>/);
    expect(html).toContain('Students never see it');
    found = { ok: true, body: { ...question, items: [{ itemId: ID, itemType: 'examQuestion' }] } };
    expect(await render({ edit: ID })).not.toContain('name="difficulty"');
  });

  it('offers the course topics by name, ticking those the question has; without them it says so and offers none', async () => {
    const [COURSE, T1, T2] = ['01JTESTCMSC0VRSE0000000001', '01JTESTT0P1C0000000000000A', '01JTESTT0P1C0000000000000B'];
    const topic = (topicId: string, name: string) => ({ topicId, title: { en: name, sv: name } });
    found = { ok: true, body: { questionId: ID, version: 3, type: 'numeric', stem: { en: 'a', sv: 'a' }, answerKey: 4, items: [], courseId: COURSE, topicIds: [T2] } };
    course = { ok: true, body: { courseId: COURSE, topics: [topic(T1, 'Limits'), topic(T2, 'Series')] } };
    const html = await render({ edit: ID });
    expect(html).toContain(`name="topicIds" value="${T1}"/> <span lang="en">Limits</span>`);
    expect(html).toContain(`name="topicIds" checked="" value="${T2}"/> <span lang="en">Series</span>`);
    expect((await render({ course: COURSE })).match(/name="topicIds"/g)).toHaveLength(2);
    course = { ok: false, status: 503, code: 'DEPENDENCY_UNAVAILABLE' };
    const failed = await render({ edit: ID });
    expect(failed).toContain('The topics could not be loaded.');
    expect(failed).not.toContain('name="topicPicker"');
  });

  it('shows the random numbers of a question again with examples of its version, and the field only where it works', async () => {
    const variables = [{ name: 'a', min: 2, max: 9, step: 1, exclude: [5] }];
    const question = { questionId: ID, version: 3, type: 'numeric', stem: { en: 'Double {{a}}', sv: 'Dubbla {{a}}' }, answerKey: '2*a', solution: { en: '{{2*a}}', sv: '{{2*a}}' }, variables, items: [{ itemId: ID, itemType: 'examQuestion' }] };
    found = { ok: true, body: question };
    const html = await render({ edit: ID });
    expect(html).toMatch(/<textarea name="variables"[^>]*>a = 2 to 9 not 5<\/textarea>/);
    expect(html).toContain('Examples of version 3');
    expect(html).toMatch(/Double (2|3|4|6|7|8|9)</);
    expect(html).toContain('>Show examples</button>');

    found = { ok: true, body: { ...question, answerKey: 'b' } };
    expect(await render({ edit: ID })).not.toContain('Examples of version');
    found = { ok: true, body: { ...question, variables: undefined, answerKey: 4, items: [{ itemId: ID, itemType: 'exercise' }] } };
    expect(await render({ edit: ID })).toContain('name="variables"');
    found = { ok: true, body: { ...question, variables: undefined, type: 'tf', answerKey: true } };
    const plain = await render({ edit: ID });
    expect(plain).not.toContain('name="variables"');
    expect(plain).not.toContain('value="examples"');
  });

  it('says so when the question does not exist, and asks for nothing with a malformed ID', async () => {
    found = { ok: false, status: 404, code: 'NOT_FOUND' };
    expect(await render({ edit: ID })).toContain('<p role="alert" class="qo-error">This item or version does not exist.</p>');
    paths.length = 0;
    await render({ edit: '../x' });
    expect(paths).toEqual(['/cms/question-bank']);
  });
});

describe('SaveError', () => {
  const show = async (state: Parameters<typeof SaveError>[0]['state']) => renderToStaticMarkup(SaveError({ state, m: await cmsMessages() }));

  it('names each refused field in the console language with the reason', async () => {
    locale = 'sv';
    const html = await show({ error: 'VALIDATION_FAILED', errors: [{ path: 'solution.sv', message: 'No HTML' }, { path: 'options[3]' }, { path: 'rubric.0.step' }, { path: 'newField' }] });
    expect(html).toContain('<li>Lösning (svenska)<span lang="en">: No HTML</span></li><li>Svarsalternativ</li><li>AI-bedömningsmall</li><li>newField</li>');
  });

  it.each([
    ['en', 'Solution (Swedish): {{a}} gets a number only from the field &quot;Random numbers&quot;', 'Fill in the field, or write single braces: {a}'],
    ['sv', 'Lösning (svenska): {{a}} får ett tal bara från fältet ”Slumptal”', 'Fyll i fältet, eller skriv enkla klamrar: {a}'],
  ])('names a {{a}} without random numbers and both ways out (%s)', async (lang, start, end) => {
    locale = lang;
    const html = await show({ error: 'VALIDATION_FAILED', errors: [{ path: 'solution.sv', message: 'english', placeholder: '{{a}}' }] });
    expect(html).toContain(`<li>${start}`);
    expect(html).toContain(`${end}</li>`);
    expect(html).not.toContain('english');
  });

  it('says how much to cut from a lesson that is too long, and nothing without an error', async () => {
    expect(await show({ error: 'VALIDATION_FAILED', errors: [{ path: 'body', message: 'x' }], tooLongBy: 312 })).toContain('Characters to cut: 312');
    expect(await show({})).toBe('');
  });
});
