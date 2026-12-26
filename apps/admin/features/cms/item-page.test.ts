import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ID = '01JTESTCMS00000000000000A1';
const QID = '01JTESTQVEST10N0000000000A';
let paths: string[] = [];
let itemType = 'examQuestion';
let versions: { version: number; state: string; locale: string }[] = [];
let question: Record<string, unknown> | undefined;

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': 'en' }) }));
vi.mock('next/navigation', () => ({ notFound: vi.fn(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('./actions', () => ({ cmsAction: vi.fn(), saveDraft: vi.fn(), saveQuestion: vi.fn() }));
vi.mock('../ops/admin-call', () => ({
  requireSection: async () => ({ admin: { adminId: 'A', groups: ['cms-editor', 'cms-reviewer'] }, title: 'Content' }),
  callAdmin: async (_h: unknown, path: string) => {
    paths.push(path);
    if (path.startsWith('/cms/question-bank/')) return question === undefined ? { ok: false, code: 'NOT_FOUND', status: 404 } : { ok: true, body: { ...question, version: Number(path.split('version=')[1]) } };
    if (path.includes('/preview')) return { ok: true, body: { version: 1, html: '<p>x</p>', widgets: [] } };
    if (path.includes('/versions')) return { ok: true, body: { items: versions.map((v) => ({ ...v, authorId: 'A', changeNote: '', createdAt: '2027-01-01T10:00:00Z' })), nextCursor: null } };
    return { ok: true, body: { itemId: ID, itemType, state: 'review', latestVersion: 3, questionId: QID, updatedAt: '2027-01-01T10:00:00Z' } };
  },
}));
for (const route of ['courses/[courseId]', 'items/[itemId]', 'items/[itemId]/versions', 'items/[itemId]/versions/[version]', 'items/[itemId]/versions/[version]/preview', 'question-bank/[questionId]']) {
  vi.doMock(`../../app/api/admin/v1/cms/${route}/route`, () => ({ GET: vi.fn() }));
}
for (const css of ['../ops/ops.css', './cms.css', 'katex/dist/katex.min.css', '@qmath/render/widgets.css']) vi.doMock(css, () => ({}));

const { default: ItemPage } = await import('../../app/(app)/(console)/content/items/[itemId]/page');
const render = async (q: Record<string, string> = {}) => renderToStaticMarkup(await ItemPage({ params: Promise.resolve({ itemId: ID }), searchParams: Promise.resolve(q) }));
const asked = () => paths.filter((p) => p.startsWith('/cms/question-bank/')).map((p) => p.split('version=')[1]);

beforeEach(() => {
  paths = [];
  itemType = 'examQuestion';
  versions = ['en', 'sv'].map((locale) => ({ version: 3, state: 'draft', locale }));
  question = { questionId: QID, type: 'numeric', stem: { en: 'Double {{a}}', sv: 'Dubbla {{a}}' }, answerKey: '2*a', solution: { en: '{{2*a}}', sv: '{{2*a}}' }, variables: [{ name: 'a', min: 2, max: 9, step: 1 }], updatedAt: 'x' };
});

describe('examples on the page of an exam question', () => {
  it('shows the newest version, in both languages, and names it', async () => {
    const html = await render();
    expect(asked()).toEqual(['3']);
    expect(html).toContain('Examples of version 3');
    expect(html).toMatch(/Double \d.*Dubbla \d/s);
    expect(html).not.toContain('Double {{a}}');
  });

  it('shows the version in review although a newer draft exists, and the version that is opened', async () => {
    versions.push({ version: 2, state: 'review', locale: 'en' }, { version: 2, state: 'review', locale: 'sv' });
    const html = await render();
    expect(asked()).toEqual(['2']);
    expect(html).toContain('Examples of version 2');
    paths = [];
    expect(await render({ preview: '1' })).toContain('Examples of version 1');
    expect(asked()).toEqual(['1']);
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
