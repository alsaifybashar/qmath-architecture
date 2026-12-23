import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const COURSE = '01JTESTCMSC0VRSE0000000001';
const [L1, L2, L3] = ['01JTESTCMS1ESS0N0000000001', '01JTESTCMS1ESS0N0000000002', '01JTESTCMS1ESS0N0000000003'];
const lesson = (lessonId: string, en: string, sv: string) => ({ lessonId, title: { en, sv } });
let chapters: unknown[] = [];

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': 'en' }) }));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('./actions', () => ({ cmsAction: vi.fn() }));
vi.mock('../ops/admin-call', () => ({
  requireSection: async () => ({ admin: { adminId: 'A', groups: ['cms-editor'] }, title: 'Content' }),
  callAdmin: async () => ({
    ok: true,
    body: {
      items: [{
        courseId: COURSE, title: { en: 'Calculus', sv: 'Analys' }, state: 'draft', premium: false, chapters, updatedAt: 'T1',
        topics: [{ topicId: L1, title: { en: 'Limits', sv: 'Gränsvärden' } }],
        lessons: [lesson(L1, 'Limits', 'Gränsvärden'), lesson(L2, 'Series', 'Serier'), lesson(L3, '', '')],
      }],
      nextCursor: null,
    },
  }),
}));
vi.mock('../../app/api/admin/v1/cms/courses/route', () => ({ GET: vi.fn() }));
vi.mock('../ops/ops.css', () => ({}));

const { default: ContentPage } = await import('../../app/(app)/(console)/content/page');
const render = async () => renderToStaticMarkup(await ContentPage({ searchParams: Promise.resolve({}) }));
const item = (place: number, id: string, title: string) =>
  `<li value="${place}"><a href="/content/items/${id}">${title}</a> <a href="/content/questions?course=${COURSE}&amp;lesson=${id}">New exercise<span class="qo-sr">: ${title}</span></a></li>`;

describe('content page', () => {
  it('lists every lesson by title, in order, with a new-exercise link, when the course has no chapters', async () => {
    chapters = [];
    expect(await render()).toContain(`<h4>Lessons</h4><ol>${item(1, L1, 'Limits / Gränsvärden')}${item(2, L2, 'Series / Serier')}${item(3, L3, L3)}</ol>`);
  });

  it('lists the topics by name, each with a rename form, and a form for a new one', async () => {
    chapters = [];
    const html = await render();
    expect(html).toContain('<summary>Topics (1)</summary>');
    const rename = html.slice(html.indexOf('aria-label="Rename topic: Limits / Gränsvärden"'), html.indexOf('aria-label="New topic"'));
    expect(rename).toContain(`name="topicId" value="${L1}"`);
    expect(rename).toContain('value="Gränsvärden"');
    expect(html.slice(html.indexOf('aria-label="New topic"'), html.indexOf('aria-label="New lesson"'))).not.toContain('name="topicId"');
  });

  it('groups lessons by chapter, then the rest, and ticks the chapter form with its own lessons', async () => {
    chapters = [{ title: { en: 'One', sv: 'Ett' }, lessonIds: [L2] }];
    const html = await render();
    expect(html).toContain(`Chapter 1: One / Ett</h4><ol>${item(2, L2, 'Series / Serier')}</ol>`);
    expect(html).toContain(`<h4>Lessons outside the chapters</h4><ol>${item(1, L1, 'Limits / Gränsvärden')}${item(3, L3, L3)}</ol>`);
    const edit = html.slice(html.indexOf('aria-label="Edit chapter: One / Ett"'), html.indexOf('Lessons outside the chapters'));
    expect(edit).toContain('name="updatedAt" value="T1"');
    expect(edit.match(/checked=""/g)).toHaveLength(1);
    expect(edit).toContain(`checked="" value="${L2}"`);
    expect(html.slice(html.indexOf('aria-label="New chapter"'))).toContain('(Chapter 1)');
  });
});
