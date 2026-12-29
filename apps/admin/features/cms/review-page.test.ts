import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const COURSE = '01JTESTCMSC0VRSE0000000001';
const [L1, L2] = ['01JTESTCMS1ESS0N0000000001', '01JTESTCMS1ESS0N0000000002'];
const entry = (itemId: string, over: object = {}) => ({
  itemId, itemType: 'lesson', title: { en: 'Limits', sv: 'Gränsvärden' }, version: 2, locales: ['sv'], state: 'approved', authorId: COURSE, ...over,
});
let groups: string[] = [];
let rows: unknown[] = [];
let watched: unknown[] = [];
const paths: string[] = [];

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': 'en' }) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock('./actions', () => ({ cmsAction: vi.fn(), runBatch: vi.fn() }));
vi.mock('../ops/admin-call', () => ({
  requireSection: async () => ({ admin: { adminId: 'A', groups }, title: 'Content' }),
  callAdmin: async (_h: unknown, path: string) => {
    paths.push(path);
    if (!path.includes('/review')) return { ok: true, body: { courseId: COURSE, title: { en: 'Calculus', sv: 'Analys' } } };
    return { ok: true, body: { items: path.includes('versions') ? watched : rows, nextCursor: 'NEXT' } };
  },
}));
vi.mock('../../app/api/admin/v1/cms/courses/[courseId]/route', () => ({ GET: vi.fn() }));
vi.mock('../../app/api/admin/v1/cms/courses/[courseId]/review/route', () => ({ GET: vi.fn() }));
vi.mock('../ops/ops.css', () => ({}));

const { default: ReviewPage } = await import('../../app/(app)/(console)/content/review/page');
const render = async (q: Record<string, string>) => renderToStaticMarkup(await ReviewPage({ searchParams: Promise.resolve({ course: COURSE, ...q }) }));

beforeEach(() => {
  groups = ['cms-editor', 'cms-reviewer'];
  rows = [entry(L1), entry(L2, { publishJob: { version: 2, status: 'queued' } })];
  watched = [];
  paths.length = 0;
});

describe('review page', () => {
  it('lists each version with a named tick box and a preview link, and says what approving means beside one code field', async () => {
    const html = await render({ step: 'approve' });
    expect(paths).toContain(`/cms/courses/${COURSE}/review?limit=40&step=approve`);
    expect(html).toContain('aria-label="Limits / Gränsvärden, Swedish, Version 2" name="entry"');
    expect(html).toContain(`href="/content/items/${L1}?preview=2"`);
    expect(html).toContain('<p id="batch-hint">Approving means that you have opened the link under Check');
    expect(html).toContain('aria-describedby="batch-hint">Approve (0)');
    expect(html).toContain('<form method="post"');
    expect(html.match(/name="code"/g)).toHaveLength(1);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain(`href="/content/review?course=${COURSE}&amp;step=approve&amp;cursor=NEXT"`);
  });

  it('names the state of each version in words with its icon, and the failed one in red words', async () => {
    rows = [entry(L1, { state: 'review' }), entry(L2, { publishJob: { version: 2, status: 'failed', error: 'PUBLISH_ERROR' } })];
    const html = await render({});
    expect(html).toContain('<span aria-hidden="true">!</span> In review');
    expect(html).toContain('<span aria-hidden="true">✕</span> Failed');
  });

  it('leads from a question to its answer key and solutions, and from an exam to its settings, not to a preview', async () => {
    rows = [entry(L1, { itemType: 'exercise', questionId: L2, locales: ['en', 'sv'] }), entry(L1, { itemType: 'examTemplate', version: 3 })];
    const html = await render({ step: 'approve' });
    expect(html).toContain(`href="/content/questions?edit=${L2}">Question, key and solutions`);
    expect(html).toContain(`href="/content/exam-templates?course=${COURSE}&amp;edit=${L1}">Exam settings`);
    expect(html).not.toContain('?preview=');
  });

  it('counts every version of a full press, two languages per lesson', async () => {
    const ids = Array.from({ length: 21 }, (_, i) => `01JTESTCMS1ESS0N00000001${String(i).padStart(2, '0')}`);
    watched = ids.slice(0, 20).flatMap((id) => [1, 2].map((version) => entry(id, { version, state: 'published', publishJob: { version, status: 'succeeded' } })));
    const html = await render({ step: 'publish', watch: ids.flatMap((id) => [`${id}.1`, `${id}.2`]).join(',') });
    expect(paths.find((p) => p.includes('versions='))?.split('versions=')[1]?.split(',')).toHaveLength(40);
    expect(html).toContain('Running: 0. Live: 40. Failed: 0.');
  });

  it('asks no code to submit, and does not offer a version whose publish is running', async () => {
    expect(await render({ step: 'submit' })).not.toContain('name="code"');
    const html = await render({ step: 'publish' });
    expect(html).toContain('Publishing is running.');
    expect(html).toMatch(new RegExp(`disabled=""[^>]*value="${L2}.2"`));
    expect(html).not.toMatch(new RegExp(`disabled=""[^>]*value="${L1}.2"`));
  });

  it('only lists without a step, or for a role that may not run it', async () => {
    expect(await render({})).not.toContain('type="checkbox"');
    groups = ['cms-editor'];
    expect(await render({ step: 'approve' })).not.toContain('type="checkbox"');
    expect(await render({ step: 'submit' })).toContain('type="checkbox"');
  });

  it('follows the queued items: running, live and failed with its reason', async () => {
    watched = [
      entry(L1, { state: 'published', publishJob: { version: 2, status: 'succeeded' } }),
      entry(L2, { publishJob: { version: 2, status: 'failed', error: 'CONTEXT_PACK_TOO_LARGE' } }),
    ];
    const html = await render({ step: 'publish', watch: `${L1}.2,${L2}.2,../x` });
    expect(paths).toContain(`/cms/courses/${COURSE}/review?limit=40&versions=${L1}.2,${L2}.2`);
    expect(html).toContain('<p role="status">Running: 0. Live: 1. Failed: 1.</p>');
    expect(html).toContain('Publishing failed. The lesson is too long.');
  });

  it('sends a malformed course back to the Content page', async () => {
    await expect(render({ course: '../x' })).rejects.toThrow('redirect:/content');
  });
});
