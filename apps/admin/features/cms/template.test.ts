import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { draftOfTemplate, percentOf, TEMPLATE_MAX_MINUTES } from './template';

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': 'en' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('./actions', () => ({ saveTemplate: vi.fn(), saveDraft: vi.fn(), saveQuestion: vi.fn(), cmsAction: vi.fn() }));

const { cmsMessages } = await import('./messages');
const { TemplateEditor } = await import('./editor');
const { editorMessagesFor } = await import('./editor-messages');
const { PublishJob } = await import('./views');
const m = await cmsMessages();
const COURSE = '01JTESTCMSC0VRSE0000000001';
const ID = '01JTESTCMS00000000000000A1';
const TEMPLATE = {
  templateId: ID, version: 3, courseId: COURSE, title: { en: 'Final', sv: 'Slutprov' }, durationSec: 5400, questionCount: 12,
  passRatio: 0.7, premium: true, selection: { topicIds: [ID], types: ['mc' as const] },
};

describe('template draft', () => {
  it('shows seconds as minutes and a ratio as a percentage', () => {
    expect(TEMPLATE_MAX_MINUTES).toBe(240);
    expect(percentOf(0.7)).toBe(70);
    expect(percentOf(2 / 3)).toBe(66.67);
    expect(draftOfTemplate(TEMPLATE)).toEqual({ titleEn: 'Final', titleSv: 'Slutprov', minutes: '90', questionCount: '12', passPercent: '70', topicIds: [ID], types: ['mc'], premium: true });
    expect(draftOfTemplate({ ...TEMPLATE, selection: {} }).types).toEqual([]);
  });
});

describe('TemplateEditor', () => {
  const topics = [{ topicId: '01JTESTT0P1C0000000000000A', title: { en: 'Limits', sv: 'Gränsvärden' } }];
  const render = (templateId?: string) =>
    renderToStaticMarkup(createElement(TemplateEditor, { courseId: COURSE, topics, ...(templateId === undefined ? {} : { templateId }), initial: draftOfTemplate(TEMPLATE), m, em: editorMessagesFor('en') }));

  it('labels every field, limits the duration to 4 hours and groups the question types', () => {
    const html = render();
    for (const label of [m.titleEn, m.titleSv, m.minutes, m.questionCount, m.passPercent]) expect(html).toContain(`<label>${label}<input`);
    expect(html).toMatch(/<label><input type="checkbox" name="premium" checked="" value="true"\/> Premium<\/label>/);
    expect(html).toContain(`max="240"`);
    expect(html).toContain('At most 4 hours (240 minutes).');
    expect(html).toContain('aria-describedby="qc-minutes-hint"');
    expect(html).toContain(`<legend>${m.questionTypes}</legend>`);
    expect(html).toContain('<label><input type="checkbox" name="types" checked="" value="mc"/> Multiple choice</label>');
    expect(html).toContain(m.templateNote.replace("'", '&#x27;'));
    expect(html).toContain(m.saveTemplate);
    expect(html).not.toContain('name="templateId"');
  });

  it('offers the topics of the course by name, and shows a saved topic the course does not have so it can be unticked', () => {
    const html = render();
    expect(html).toContain(`<legend>${m.topicIdsTemplate}</legend>`);
    expect(html).toContain('<input type="checkbox" name="topicIds" value="01JTESTT0P1C0000000000000A"/> <span lang="en">Limits</span> / <span lang="sv">Gränsvärden</span>');
    expect(html).toContain(`<input type="checkbox" name="topicIds" checked="" value="${ID}"/> <code>${ID}</code> (${m.unknownTopic})`);
  });

  it('says an edit saves a new version', () => {
    const html = render(ID);
    expect(html).toContain(`name="templateId" value="${ID}"`);
    expect(html).toContain(m.editTemplateHint);
    expect(html).toContain(m.saveTemplateVersion);
  });
});

describe('PublishJob', () => {
  const render = (status: 'queued' | 'running' | 'succeeded' | 'failed', error?: string) =>
    renderToStaticMarkup(createElement(PublishJob, { job: { version: 3, status, ...(error === undefined ? {} : { error }) }, m }));

  it('announces a running, a live and a failed publish, with a readable reason', () => {
    for (const status of ['queued', 'running'] as const) expect(render(status)).toBe(`<p role="status">${m.version} 3: ${m.jobRunning} ${m.jobWait}</p>`);
    expect(render('succeeded')).toBe(`<p role="status" class="qo-ok">${m.version} 3: ${m.jobDone}</p>`);
    expect(render('failed', 'CONTEXT_PACK_TOO_LARGE')).toBe(`<p role="alert" class="qo-error">${m.version} 3: ${m.jobFailed} ${m.publishErrors['CONTEXT_PACK_TOO_LARGE']}</p>`);
    // A code the console does not know, or none, still gives the editor something to do.
    for (const code of ['toString', undefined]) expect(render('failed', code)).toContain(m.publishErrors['PUBLISH_ERROR']);
  });
});
