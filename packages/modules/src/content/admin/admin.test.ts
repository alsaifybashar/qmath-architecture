import { describe, expect, it } from 'vitest';
import type { AdminIdentity } from '@qmath/authz';
import { ProblemError } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createContentAdmin } from './index.js';

const EDITOR: AdminIdentity = { adminId: '01JTESTADM1N0000000000000A', groups: ['cms-editor'] };
const COURSE = '01JTESTC0VRSE0000000000000';
const ITEM = '01JTEST1TEM00000000000000A';
const T = new Date('2026-12-12T10:00:00Z');
const title = { en: 'Limits', sv: 'Gränsvärden' };
const courseRow = (over: Record<string, unknown> = {}) => ({
  id: COURSE, title, description: null, premium: false, chapters: [], updated_at: T, published: false, ...over,
});
const itemRow = (over: Record<string, unknown> = {}) => ({
  id: ITEM, item_type: 'lesson', course_id: COURSE, title, published_version: null, unpublished_at: null,
  latest_version: null, latest_status: null, ...over,
});
const versionRow = (over: Record<string, unknown> = {}) => ({
  item_id: ITEM, version: 1, locale: 'sv', status: 'draft', body: { markdown: '# Hej', changeNote: 'first' },
  author_id: EDITOR.adminId, created_at: T, ...over,
});

function setup(respond: (text: string, values: readonly unknown[]) => unknown[] = () => []) {
  const { db, calls } = fakeDb(respond);
  return { port: createContentAdmin(db), calls };
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProblemError) return error.code;
    throw error;
  }
  throw new Error('expected a problem');
}

const page = { cursor: undefined, limit: 20 };

describe('content admin port', () => {
  it('refuses a student identity and non-editor roles before touching the database', async () => {
    const { port, calls } = setup();
    const student = { adminId: '01JTESTSTVDENTA00000000000', groups: [] } as AdminIdentity;
    const claimsOnly = { qmathUserId: '01JTESTSTVDENTA00000000000' } as unknown as AdminIdentity;
    const support: AdminIdentity = { adminId: EDITOR.adminId, groups: ['admin-support', 'cms-reviewer'] };
    for (const who of [student, claimsOnly, support]) {
      expect(await code(port.listCourses(who, page))).toBe('FORBIDDEN');
      expect(await code(port.createCourse(who, { title }))).toBe('FORBIDDEN');
      expect(await code(port.getCourse(who, COURSE))).toBe('FORBIDDEN');
      expect(await code(port.updateCourse(who, COURSE, { title }))).toBe('FORBIDDEN');
      expect(await code(port.createLesson(who, COURSE, { title }))).toBe('FORBIDDEN');
      expect(await code(port.getItem(who, ITEM))).toBe('FORBIDDEN');
      expect(await code(port.listVersions(who, ITEM, page))).toBe('FORBIDDEN');
      expect(await code(port.createVersion(who, ITEM, { locale: 'sv', body: 'x', changeNote: 'n' }))).toBe('FORBIDDEN');
      expect(await code(port.getVersion(who, ITEM, 1))).toBe('FORBIDDEN');
    }
    expect(calls).toHaveLength(0);
  });

  it('creates a course as the system actor with a slug and the editor as creator', async () => {
    const { port, calls } = setup((text) => (text.includes('from content.courses c') ? [courseRow()] : []));
    const course = await port.createCourse({ adminId: EDITOR.adminId, groups: ['admin-super'] }, { title, premium: true });
    expect(course).toMatchObject({ courseId: COURSE, title, state: 'draft', chapters: [], updatedAt: '2026-12-12T10:00:00Z' });
    const insert = calls.find((c) => c.text.includes('insert into content.courses'));
    expect(insert?.values[1]).toBe(String(insert?.values[0]).toLowerCase());
    expect(insert?.values[4]).toBe(true);
    expect(insert?.values[6]).toBe(EDITOR.adminId);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
  });

  it('rejects chapters that list lessons from elsewhere', async () => {
    const { port, calls } = setup((text) => (text.includes('from content.courses c') ? [courseRow()] : []));
    const chapters = [{ title, lessonIds: [ITEM] }];
    expect(await code(port.updateCourse(EDITOR, COURSE, { title, chapters }))).toBe('VALIDATION_FAILED');
    expect(calls.some((c) => c.text.startsWith('update content.courses'))).toBe(false);
  });

  it('pages courses by id', async () => {
    const rows = [courseRow({ id: '01JTESTC0VRSE000000000000C' }), courseRow({ id: '01JTESTC0VRSE000000000000B' }), courseRow()];
    const { port, calls } = setup(() => rows);
    const result = await port.listCourses(EDITOR, { cursor: { id: '01JTESTC0VRSE000000000000D' }, limit: 2 });
    expect(result.items).toHaveLength(2);
    expect(result.nextCursor).not.toBeNull();
    expect(calls[0]?.values).toEqual(['01JTESTC0VRSE000000000000D', 3]);
  });

  it('404s an unknown or malformed course', async () => {
    expect(await code(setup().port.getCourse(EDITOR, COURSE))).toBe('NOT_FOUND');
    expect(await code(setup().port.getCourse(EDITOR, '../etc'))).toBe('NOT_FOUND');
  });

  it('creates a lesson and adds it to the chosen chapter', async () => {
    const chapters = [{ title, lessonIds: [] as string[] }];
    const { port, calls } = setup((text) =>
      text.includes('select chapters') ? [{ chapters }] : text.includes('from content.items i') ? [itemRow()] : [],
    );
    const item = await port.createLesson(EDITOR, COURSE, { title, chapterIndex: 0 });
    expect(item).toEqual({ itemId: ITEM, itemType: 'lesson', courseId: COURSE, title, state: 'draft' });
    const update = calls.find((c) => c.text.startsWith('update content.courses set chapters'));
    expect(JSON.parse(String(update?.values[1]))[0].lessonIds).toHaveLength(1);
  });

  it('refuses a chapter index that does not exist', async () => {
    const { port, calls } = setup((text) => (text.includes('select chapters') ? [{ chapters: [] }] : []));
    expect(await code(port.createLesson(EDITOR, COURSE, { title, chapterIndex: 2 }))).toBe('VALIDATION_FAILED');
    expect(calls.some((c) => c.text.includes('insert into content.items'))).toBe(false);
  });

  it('reports item state from the publish columns, then the latest version', async () => {
    const state = async (over: Record<string, unknown>) => (await setup(() => [itemRow(over)]).port.getItem(EDITOR, ITEM)).state;
    expect(await state({ latest_version: 3, latest_status: 'review' })).toBe('review');
    expect(await state({ published_version: 2, latest_version: 3, latest_status: 'draft' })).toBe('published');
    expect(await state({ published_version: 2, unpublished_at: T })).toBe('unpublished');
  });

  it('saves a draft as the next version for the item, with the locale title for the catalogue', async () => {
    const { port, calls } = setup((text) =>
      text.includes('from content.items i') ? [itemRow({ latest_version: 4, latest_status: 'draft' })] : text.includes('insert into content.item_versions') ? [versionRow({ version: 5 })] : [],
    );
    const v = await port.createVersion(EDITOR, ITEM, { locale: 'sv', body: '# Hej', changeNote: 'first', tutorMode: 'hint' });
    expect(v).toMatchObject({ itemId: ITEM, version: 5, state: 'draft', body: '# Hej', authorId: EDITOR.adminId });
    expect(calls.find((c) => c.text.includes('from content.items i'))?.text).toContain('for update');
    const insert = calls.find((c) => c.text.includes('insert into content.item_versions'));
    expect(insert?.values[1]).toBe(5);
    expect(JSON.parse(String(insert?.values[3]))).toEqual({ markdown: '# Hej', tutorMode: 'hint', changeNote: 'first', title: 'Gränsvärden' });
  });

  it('reads one version, maps superseded to unpublished, and 404s bad versions', async () => {
    const { port } = setup(() => [versionRow({ status: 'superseded' })]);
    expect((await port.getVersion(EDITOR, ITEM, 1)).state).toBe('unpublished');
    expect(await code(port.getVersion(EDITOR, ITEM, 0))).toBe('NOT_FOUND');
    expect(await code(setup().port.getVersion(EDITOR, ITEM, 1))).toBe('NOT_FOUND');
  });

  it('lists versions newest first for an existing item only', async () => {
    const { port, calls } = setup((text) => (text.includes('from content.items i') ? [itemRow()] : [versionRow({ version: 2 }), versionRow()]));
    const result = await port.listVersions(EDITOR, ITEM, { cursor: { version: 3 }, limit: 20 });
    expect(result.items.map((v) => v.version)).toEqual([2, 1]);
    expect(calls[1]?.values).toEqual([ITEM, 3, 21]);
    expect(await code(setup().port.listVersions(EDITOR, ITEM, page))).toBe('NOT_FOUND');
  });

  describe('workflow', () => {
    const REVIEWER: AdminIdentity = { adminId: '01JTESTREV1EWER00000000000', groups: ['cms-reviewer'] };
    const ctx = { correlationId: '01JTESTC0RRE1AT10N00000000' };
    const withVersion = (status: string, extra: (text: string) => unknown[] | undefined = () => undefined) =>
      setup((text) => extra(text) ?? (text.includes('content.item_versions') ? [versionRow({ status })] : text.includes('from content.items i') ? [itemRow()] : []));

    it('keeps each step to its role, and a student identity out of all of them', async () => {
      const student = { adminId: '01JTESTSTVDENTA00000000000', groups: [] } as AdminIdentity;
      const { port, calls } = setup();
      for (const who of [student, EDITOR]) {
        expect(await code(port.approveVersion(who, ITEM, 1))).toBe('FORBIDDEN');
        expect(await code(port.rejectVersion(who, ITEM, 1))).toBe('FORBIDDEN');
        expect(await code(port.publishVersion(who, ITEM, 1, ctx))).toBe('FORBIDDEN');
        expect(await code(port.unpublishItem(who, ITEM, ctx))).toBe('FORBIDDEN');
      }
      expect(await code(port.submitVersion(student, ITEM, 1))).toBe('FORBIDDEN');
      expect(await code(port.submitVersion(REVIEWER, ITEM, 1))).toBe('FORBIDDEN');
      expect(calls).toHaveLength(0);
    });

    it('moves draft to review under a row lock, and refuses any other start state', async () => {
      const { port, calls } = withVersion('draft');
      await port.submitVersion(EDITOR, ITEM, 1);
      expect(calls[0]?.text).toContain('for update');
      expect(calls[1]?.values.slice(2)).toEqual(['review', null]);
      expect(await code(withVersion('approved').port.submitVersion(EDITOR, ITEM, 1))).toBe('CONFLICT');
      expect(await code(setup().port.submitVersion(EDITOR, ITEM, 1))).toBe('NOT_FOUND');
    });

    it('approves as a different reviewer, never the author', async () => {
      const { port, calls } = withVersion('review');
      await port.approveVersion(REVIEWER, ITEM, 1);
      expect(calls[1]?.values.slice(2)).toEqual(['approved', REVIEWER.adminId]);
      const self: AdminIdentity = { adminId: EDITOR.adminId, groups: ['cms-editor', 'cms-reviewer'] };
      expect(await code(withVersion('review').port.approveVersion(self, ITEM, 1))).toBe('FORBIDDEN');
    });

    it('rejects back to draft', async () => {
      const { port, calls } = withVersion('review');
      await port.rejectVersion(REVIEWER, ITEM, 1);
      expect(calls[1]?.values.slice(2)).toEqual(['draft', null]);
    });

    it('publishes an approved version: job row and queue message in one transaction', async () => {
      const { port, calls } = withVersion('approved', (text) => (text.includes('from content.publish_jobs') ? [] : undefined));
      const { publishJobId } = await port.publishVersion(REVIEWER, ITEM, 1, ctx);
      const insert = calls.find((c) => c.text.includes('insert into content.publish_jobs'));
      expect(insert?.values).toEqual([publishJobId, ITEM, 1, 'publish', REVIEWER.adminId]);
      const send = calls.find((c) => c.text.includes('pgmq.send'));
      expect(JSON.parse(String(send?.values[0]))).toEqual({ jobId: publishJobId, correlationId: ctx.correlationId });
    });

    it('refuses to publish a draft or while a job is active', async () => {
      expect(await code(withVersion('draft').port.publishVersion(REVIEWER, ITEM, 1, ctx))).toBe('CONFLICT');
      const busy = withVersion('approved', (text) => (text.includes('from content.publish_jobs') ? [{}] : undefined));
      expect(await code(busy.port.publishVersion(REVIEWER, ITEM, 1, ctx))).toBe('CONFLICT');
      expect(busy.calls.some((c) => c.text.includes('pgmq.send'))).toBe(false);
    });

    it('unpublishes: marks the item, queues the catalogue rebuild and emits content.unpublished', async () => {
      const { port, calls } = setup((text) => (text.includes('from content.items i') ? [itemRow({ published_version: 3 })] : []));
      await port.unpublishItem(REVIEWER, ITEM, ctx);
      expect(calls.find((c) => c.text.includes('insert into content.publish_jobs'))?.values[3]).toBe('unpublish');
      expect(calls.some((c) => c.text.includes('set unpublished_at'))).toBe(true);
      const event = String(calls.find((c) => c.text.includes('.outbox'))?.values[3]);
      expect(event).toContain('content.unpublished');
      expect(event).toContain('"version":3');
    });

    it('will not unpublish an item that is not live', async () => {
      expect(await code(setup(() => [itemRow()]).port.unpublishItem(REVIEWER, ITEM, ctx))).toBe('CONFLICT');
      expect(await code(setup(() => [itemRow({ published_version: 2, unpublished_at: T })]).port.unpublishItem(REVIEWER, ITEM, ctx))).toBe('CONFLICT');
    });
  });
});
