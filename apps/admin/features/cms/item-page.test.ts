import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ID = '01JTESTCMS00000000000000A1';
const QID = '01JTESTQVEST10N0000000000A';
let paths: string[] = [];
let itemType = 'examQuestion';
let question: Record<string, unknown> | undefined;

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': 'en' }) }));
vi.mock('next/navigation', () => ({ notFound: vi.fn(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('./actions', () => ({ cmsAction: vi.fn(), saveDraft: vi.fn(), saveQuestion: vi.fn() }));
vi.mock('../ops/admin-call', () => ({
  requireSection: async () => ({ admin: { adminId: 'A', groups: ['cms-editor', 'cms-reviewer'] }, title: 'Content' }),
  callAdmin: async (_h: unknown, path: string) => {
    paths.push(path);
    if (path.startsWith('/cms/question-bank/')) return question === undefined ? { ok: false, code: 'NOT_FOUND', status: 404 } : { ok: true, body: question };
    if (path.includes('/versions')) return { ok: true, body: { items: [], nextCursor: null } };
    return { ok: true, body: { itemId: ID, itemType, state: 'review', latestVersion: 3, questionId: QID, updatedAt: '2027-01-01T10:00:00Z' } };
  },
}));
for (const route of ['courses/[courseId]', 'items/[itemId]', 'items/[itemId]/versions', 'items/[itemId]/versions/[version]', 'items/[itemId]/versions/[version]/preview', 'question-bank/[questionId]']) {
  vi.doMock(`../../app/api/admin/v1/cms/${route}/route`, () => ({ GET: vi.fn() }));
}
for (const css of ['../ops/ops.css', './cms.css', 'katex/dist/katex.min.css', '@qmath/render/widgets.css']) vi.doMock(css, () => ({}));

const { default: ItemPage } = await import('../../app/(app)/(console)/content/items/[itemId]/page');
const render = async () => renderToStaticMarkup(await ItemPage({ params: Promise.resolve({ itemId: ID }), searchParams: Promise.resolve({}) }));
const asked = () => paths.filter((p) => p.startsWith('/cms/question-bank/'));

beforeEach(() => {
  paths = [];
  itemType = 'examQuestion';
  question = { questionId: QID, version: 3, type: 'numeric', stem: { en: 'Double {{a}}', sv: 'Dubbla {{a}}' }, answerKey: '2*a', solution: { en: '{{2*a}}', sv: '{{2*a}}' }, variables: [{ name: 'a', min: 2, max: 9, step: 1 }], updatedAt: 'x' };
});

describe('examples on the page of an exam question', () => {
  it('shows the newest version, in both languages, and names it', async () => {
    const html = await render();
    expect(asked()).toEqual([`/cms/question-bank/${QID}`]);
    expect(html).toContain('Examples of version 3');
    expect(html).toMatch(/Double \d.*Dubbla \d/s);
    expect(html).not.toContain('Double {{a}}');
  });

  it('says so when they cannot be drawn or loaded, and shows nothing for a question without random numbers', async () => {
    question = { ...question, answerKey: 'b' };
    expect(await render()).toMatch(/role="alert"[^>]*>Version 3[^<]*random numbers that work in every draw/);
    question = { ...question, answerKey: 4, variables: undefined };
    expect(await render()).not.toMatch(/Examples of|role="alert"/);
    question = undefined;
    expect(await render()).toContain('role="alert"');
    itemType = 'lesson';
    paths = [];
    await render();
    expect(asked()).toEqual([]);
  });
});
