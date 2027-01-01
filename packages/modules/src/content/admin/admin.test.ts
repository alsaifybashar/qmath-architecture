import { describe, expect, it } from 'vitest';
import type { AdminIdentity } from '@qmath/authz';
import { ProblemError } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { buildArtifacts } from '../publisher/bundle.js';
import { createContentAdmin, questionExamples, topicCycle } from './index.js';

const EDITOR: AdminIdentity = { adminId: '01JTESTADM1N0000000000000A', groups: ['cms-editor'] };
const COURSE = '01JTESTC0VRSE0000000000000';
const ITEM = '01JTEST1TEM00000000000000A';
const T = new Date('2026-12-12T10:00:00Z');
const title = { en: 'Limits', sv: 'Gränsvärden' };
const courseRow = (over: Record<string, unknown> = {}) => ({
  id: COURSE, title, description: null, premium: false, chapters: [], lessons: [], topics: [], updated_at: T, published: false, ...over,
});
const itemRow = (over: Record<string, unknown> = {}) => ({
  id: ITEM, item_type: 'lesson', course_id: COURSE, title, position: 0, published_version: null, unpublished_at: null,
  latest_version: null, latest_status: null, topic_ids: [], ...over,
});
const versionRow = (over: Record<string, unknown> = {}) => ({
  item_id: ITEM, version: 1, locale: 'sv', status: 'draft', body: { markdown: '# Hej', changeNote: 'first' },
  author_id: EDITOR.adminId, created_at: T, ...over,
});

const FOREIGN_TOPIC = '01JTESTT0P1C0000000000000Z';

/** Every topic but `FOREIGN_TOPIC` belongs to the course at hand. */
function setup(respond: (text: string, values: readonly unknown[]) => unknown[] = () => [], isOnlyActiveAdmin?: (adminId: string) => Promise<boolean>) {
  const { db, calls } = fakeDb((text, values) =>
    text.startsWith('select id from content.topics') ? (values[1] as string[]).filter((id) => id !== FOREIGN_TOPIC).map((id) => ({ id })) : respond(text, values),
  );
  return { port: createContentAdmin(db, isOnlyActiveAdmin), calls };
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
      expect(await code(port.updateLesson(who, COURSE, ITEM, { title }))).toBe('FORBIDDEN');
      expect(await code(port.createTopic(who, COURSE, { title }))).toBe('FORBIDDEN');
      expect(await code(port.renameTopic(who, COURSE, ITEM, { title }))).toBe('FORBIDDEN');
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
    expect(course).toMatchObject({ courseId: COURSE, title, state: 'draft', chapters: [], updatedAt: '2026-12-12T10:00:00.000Z' });
    const insert = calls.find((c) => c.text.includes('insert into content.courses'));
    expect(insert?.values[1]).toBe(String(insert?.values[0]).toLowerCase());
    expect(insert?.values[4]).toBe(true);
    expect(insert?.values[6]).toBe(EDITOR.adminId);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
  });

  it('rejects chapters that list lessons from elsewhere', async () => {
    const { port, calls } = setup((text) => (text.includes('from content.courses') ? [courseRow()] : []));
    const chapters = [{ title, lessonIds: [ITEM] }];
    expect(await code(port.updateCourse(EDITOR, COURSE, { title, chapters }))).toBe('VALIDATION_FAILED');
    expect(calls.some((c) => c.text.startsWith('update content.courses'))).toBe(false);
  });

  it('refuses a course or lesson save made from an older course, under the course lock', async () => {
    const { port, calls } = setup((text) => (text.includes('from content.courses') ? [courseRow()] : []));
    const expectedUpdatedAt = '2026-12-12T09:59:59.999Z';
    expect(await code(port.updateCourse(EDITOR, COURSE, { title, expectedUpdatedAt }))).toBe('CONFLICT');
    expect(await code(port.createLesson(EDITOR, COURSE, { title, chapterIndex: 0, expectedUpdatedAt }))).toBe('CONFLICT');
    expect(calls.map((c) => c.text.includes('for update'))).toEqual([true, true]);
    expect(await port.updateCourse(EDITOR, COURSE, { title, expectedUpdatedAt: '2026-12-12T11:00:00+01:00' })).toMatchObject({ courseId: COURSE });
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

  describe('updateLesson', () => {
    const OTHER = '01JTEST1TEM00000000000000B';
    const LAST = '01JTEST1TEM00000000000000C';
    const course = (exists = true) =>
      setup((text) =>
        text.startsWith('select chapters') ? (exists ? [{ chapters: [] }] : []) : text.startsWith('select id from content.items') ? [{ id: ITEM }, { id: OTHER }, { id: LAST }] : text.includes('from content.items i') ? [itemRow()] : [],
      );
    const newTitle = { en: 'Limits I', sv: 'Gränsvärden I' };

    it('renames under the course lock and leaves the order alone without a position', async () => {
      const { port, calls } = course();
      expect(await port.updateLesson(EDITOR, COURSE, ITEM, { title: newTitle })).toMatchObject({ itemId: ITEM });
      expect(calls[0]?.text).toContain('for update');
      expect(calls.find((c) => c.text.startsWith('update content.items set title'))?.values).toEqual([ITEM, newTitle]);
      expect(calls.some((c) => c.text.includes('set position'))).toBe(false);
    });

    it.each([[0, [ITEM, OTHER, LAST]], [1, [OTHER, ITEM, LAST]], [99, [OTHER, LAST, ITEM]]])('moves it to place %i and renumbers the rest', async (position, order) => {
      const { port, calls } = course();
      await port.updateLesson(EDITOR, COURSE, ITEM, { title: newTitle, position });
      expect(calls.find((c) => c.text.includes('set position'))?.values).toEqual([order]);
    });

    it('is 404 for an unknown course and for an item that is not a lesson of it, and writes nothing', async () => {
      const gone = course(false);
      expect(await code(gone.port.updateLesson(EDITOR, COURSE, ITEM, { title: newTitle }))).toBe('NOT_FOUND');
      const { port, calls } = course();
      expect(await code(port.updateLesson(EDITOR, COURSE, '01JTEST1TEM00000000000000D', { title: newTitle, position: 0 }))).toBe('NOT_FOUND');
      expect([...gone.calls, ...calls].some((c) => c.text.startsWith('update'))).toBe(false);
    });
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

  it('refuses a lesson exactly when the publisher would reject it as too long, naming what to cut', async () => {
    const save = async (markdown: string) => {
      const { port, calls } = setup((text) => (text.includes('from content.items i') ? [itemRow()] : text.includes('insert into content.item_versions') ? [versionRow()] : []));
      const tooLongBy = await port.createVersion(EDITOR, ITEM, { locale: 'sv', body: markdown, changeNote: 'n' }).then(() => 0, (e: ProblemError) => e.extra?.['tooLongBy']);
      const saved = calls.some((c) => c.text.includes('insert into content.item_versions'));
      const publish = () =>
        buildArtifacts({ itemId: ITEM, itemType: 'lesson', courseId: COURSE, premium: false, topicIds: [], version: 1, bodies: { sv: { markdown, title: title.sv, changeNote: 'n' } } });
      return { tooLongBy, saved, publish };
    };
    const over = Number((await save('x'.repeat(9_000))).tooLongBy);
    const longest = 9_000 - over;
    const fits = await save('x'.repeat(longest));
    expect(fits).toMatchObject({ tooLongBy: 0, saved: true });
    expect(fits.publish).not.toThrow();
    const refused = await save('x'.repeat(longest + 1));
    expect(refused).toMatchObject({ tooLongBy: 1, saved: false });
    expect(refused.publish).toThrow('CONTEXT_PACK_TOO_LARGE');
  });

  it('reads one version, maps superseded to unpublished, and 404s bad versions', async () => {
    const { port } = setup(() => [versionRow({ status: 'superseded' })]);
    expect((await port.getVersion(EDITOR, ITEM, 1)).state).toBe('unpublished');
    expect(await code(port.getVersion(EDITOR, ITEM, 0))).toBe('NOT_FOUND');
    expect(await code(setup().port.getVersion(EDITOR, ITEM, 1))).toBe('NOT_FOUND');
  });

  it('lists versions newest first for an existing item only', async () => {
    const { port, calls } = setup((text) => (text.includes('from content.items i') ? [itemRow()] : [versionRow({ version: 2 }), versionRow()]));
    const result = await port.listVersions(EDITOR, ITEM, { cursor: { version: 3, locale: 'en' }, limit: 20 });
    expect(result.items.map((v) => v.version)).toEqual([2, 1]);
    expect(calls[1]?.values).toEqual([ITEM, 3, 21, 'en']);
    expect(calls[1]?.text).toContain('(version, locale) < ($2, $4)');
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
      expect(calls[1]?.values.slice(2)).toEqual(['review', null, false]);
      expect(await code(withVersion('approved').port.submitVersion(EDITOR, ITEM, 1))).toBe('CONFLICT');
      expect(await code(setup().port.submitVersion(EDITOR, ITEM, 1))).toBe('NOT_FOUND');
    });

    it('approves as a different reviewer, never the author', async () => {
      const { port, calls } = withVersion('review');
      await port.approveVersion(REVIEWER, ITEM, 1);
      expect(calls[1]?.values.slice(2)).toEqual(['approved', REVIEWER.adminId, false]);
      const self: AdminIdentity = { adminId: EDITOR.adminId, groups: ['cms-editor', 'cms-reviewer'] };
      expect(await code(withVersion('review').port.approveVersion(self, ITEM, 1))).toBe('FORBIDDEN');
    });

    it('lets the author approve only when the admin module says they are the only active admin (ADR-0054)', async () => {
      const self: AdminIdentity = { adminId: EDITOR.adminId, groups: ['cms-editor', 'cms-reviewer'] };
      const asked: string[] = [];
      const review = (answer: () => Promise<boolean>) =>
        setup((text) => (text.includes('content.item_versions') ? [versionRow({ status: 'review' })] : []), (id) => (asked.push(id), answer()));
      const sole = review(async () => true);
      await sole.port.approveVersion(self, ITEM, 1);
      expect(sole.calls[1]?.values.slice(2)).toEqual(['approved', self.adminId, true]);
      expect(asked).toEqual([self.adminId]);

      const refusals: [() => Promise<boolean>, string][] = [
        [async () => false, 'FORBIDDEN'],
        [() => Promise.reject(new Error('admin database down')), 'DEPENDENCY_UNAVAILABLE'],
      ];
      for (const [answer, expected] of refusals) {
        const { port, calls } = review(answer);
        expect(await code(port.approveVersion(self, ITEM, 1))).toBe(expected);
        expect(calls.some((c) => c.text.startsWith('update'))).toBe(false);
      }

      const other = review(async () => true);
      await other.port.approveVersion(REVIEWER, ITEM, 1);
      expect(other.calls[1]?.values.slice(2)).toEqual(['approved', REVIEWER.adminId, false]);
      expect(asked).toHaveLength(3);
    });

    it('rejects back to draft', async () => {
      const { port, calls } = withVersion('review');
      await port.rejectVersion(REVIEWER, ITEM, 1);
      expect(calls[1]?.values.slice(2)).toEqual(['draft', null, false]);
    });

    it('publishes an approved version: job row and queue message in one transaction', async () => {
      const { port, calls } = withVersion('approved', (text) => (text.includes('from content.publish_jobs') ? [] : undefined));
      const { publishJobId } = await port.publishVersion(REVIEWER, ITEM, 1, ctx);
      const insert = calls.find((c) => c.text.includes('insert into content.publish_jobs'));
      expect(insert?.values).toEqual([publishJobId, ITEM, 1, 'publish', REVIEWER.adminId, ctx.correlationId]);
      const send = calls.find((c) => c.text.includes('pgmq.send'));
      expect(JSON.parse(String(send?.values[0]))).toEqual({ jobId: publishJobId });
    });

    it('moves both locale rows of a version together and refuses if either is in another state', async () => {
      const both = setup((text) =>
        text.includes('content.item_versions') ? [versionRow({ locale: 'en', status: 'review' }), versionRow({ status: 'draft' })] : [],
      );
      expect(await code(both.port.approveVersion(REVIEWER, ITEM, 1))).toBe('CONFLICT');
      expect(both.calls.some((c) => c.text.startsWith('update'))).toBe(false);
      const authored = setup((text) =>
        text.includes('content.item_versions') ? [versionRow({ locale: 'en', status: 'review', author_id: REVIEWER.adminId }), versionRow({ status: 'review' })] : [],
      );
      expect(await code(authored.port.approveVersion(REVIEWER, ITEM, 1))).toBe('FORBIDDEN');
    });

    it('refuses a free-text draft on an exam question or exercise: its versions come from the question bank', async () => {
      for (const itemType of ['examQuestion', 'exercise']) {
        const { port, calls } = setup((text) => (text.includes('from content.items i') ? [itemRow({ item_type: itemType })] : []));
        expect(await code(port.createVersion(EDITOR, ITEM, { locale: 'sv', body: 'x', changeNote: 'n' }))).toBe('CONFLICT');
        expect(calls.some((c) => c.text.includes('insert into content.item_versions'))).toBe(false);
      }
    });

    it('refuses to publish a draft or while a job is active', async () => {
      expect(await code(withVersion('draft').port.publishVersion(REVIEWER, ITEM, 1, ctx))).toBe('CONFLICT');
      const busy = withVersion('approved', (text) => (text.includes('from content.publish_jobs') ? [{}] : undefined));
      expect(await code(busy.port.publishVersion(REVIEWER, ITEM, 1, ctx))).toBe('CONFLICT');
      expect(busy.calls.some((c) => c.text.includes('pgmq.send'))).toBe(false);
    });

    describe('a graded item needs its answer key and a solution in both locales (ADR-0047)', () => {
      const solution = { en: 'Add: $2+2=4$.', sv: 'Addera: $2+2=4$.' };
      const graded = (itemType: string, question: Record<string, unknown> | undefined) =>
        withVersion('approved', (text) =>
          text.includes('from content.publish_jobs')
            ? []
            : text.includes('from content.questions')
              ? question === undefined ? [] : [{ type: 'numeric', stem: {}, answer_key: 4, solution, ...question }]
              : text.includes('from content.items i')
                ? [itemRow({ item_type: itemType })]
                : undefined,
        );
      async function missing(promise: Promise<unknown>): Promise<unknown> {
        try {
          await promise;
        } catch (error) {
          if (error instanceof ProblemError && error.code === 'CONFLICT') return error.extra?.['missing'];
          throw error;
        }
        throw new Error('expected a conflict');
      }

      it('publishes an exam question or exercise whose question at that version is complete', async () => {
        for (const type of ['examQuestion', 'exercise']) {
          const { port, calls } = graded(type, {});
          await port.publishVersion(REVIEWER, ITEM, 1, ctx);
          expect(calls.find((c) => c.text.includes('from content.questions'))?.values).toEqual([ITEM, 1]);
          expect(calls.some((c) => c.text.includes('pgmq.send'))).toBe(true);
        }
      });

      it('publishes a symbolic question without a tolerance and units, and a numeric one with both', async () => {
        for (const question of [{ type: 'symbolic', answer_key: 'x^2', tolerance: null, units: null }, { tolerance: '0.01', units: 'm/s' }]) {
          const { port, calls } = graded('exercise', question);
          await port.publishVersion(REVIEWER, ITEM, 1, ctx);
          expect(calls.some((c) => c.text.includes('pgmq.send'))).toBe(true);
        }
      });

      it('checks the question an attached item names, not the item ID (ADR-0049)', async () => {
        const QID = '01JTESTQVEST10N00000000000';
        const { port, calls } = withVersion('approved', (text) =>
          text.includes('from content.publish_jobs')
            ? []
            : text.includes('from content.questions')
              ? [{ type: 'numeric', stem: {}, answer_key: 4, solution }]
              : text.includes('from content.items i') ? [itemRow({ item_type: 'exercise', question_id: QID })] : undefined,
        );
        await port.publishVersion(REVIEWER, ITEM, 1, ctx);
        expect(calls.find((c) => c.text.includes('from content.questions'))?.values).toEqual([QID, 1]);
      });

      it('refuses each missing or blank locale, a missing key and a missing question with 409 extra.missing, queueing nothing', async () => {
        const cases: [Record<string, unknown> | undefined, string[]][] = [
          [{ solution: null }, ['solution.en', 'solution.sv']],
          [{ solution: { en: solution.en, sv: '  ' } }, ['solution.sv']],
          [{ solution: { en: '', sv: solution.sv } }, ['solution.en']],
          [{ answer_key: null }, ['answerKey']],
          [{ type: 'mc', answer_key: ['a'], options: null }, ['options']],
          [undefined, ['answerKey', 'solution.en', 'solution.sv']],
          [{ type: 'symbolic', answer_key: 'x^2', tolerance: '0', units: null }, ['emptyToleranceAndUnits']],
          [{ stem: { en: '{{a}}', sv: '{{a}}' }, answer_key: 'b', variables: [{ name: 'a', min: 1, max: 2, step: 1 }] }, ['variables']],
          [{ type: 'symbolic', answer_key: 'sqrt(2)', tolerance: null, units: 'm' }, ['emptyToleranceAndUnits']],
          [{ type: 'symbolic', answer_key: 'x^2', tolerance: '0.1', units: 'm', solution: null }, ['solution.en', 'solution.sv', 'emptyToleranceAndUnits']],
        ];
        for (const [question, expected] of cases) {
          const { port, calls } = graded('examQuestion', question);
          expect(await missing(port.publishVersion(REVIEWER, ITEM, 1, ctx))).toEqual(expected);
          expect(calls.some((c) => c.text.includes('insert into content.publish_jobs') || c.text.includes('pgmq.send'))).toBe(false);
        }
      });

      it('does not ask a lesson for a question', async () => {
        const { port, calls } = graded('lesson', undefined);
        await port.publishVersion(REVIEWER, ITEM, 1, ctx);
        expect(calls.some((c) => c.text.includes('from content.questions'))).toBe(false);
      });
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

  it('refuses an unsafe draft before touching the database', async () => {
    const { port, calls } = setup();
    expect(await code(port.createVersion(EDITOR, ITEM, { locale: 'sv', body: '<script>x</script>', changeNote: 'n' }))).toBe('VALIDATION_FAILED');
    expect(await code(port.createVersion(EDITOR, ITEM, { locale: 'sv', body: 'ok', changeNote: 'n', widgets: [{ caption: '[x](javascript:y)' }] }))).toBe('VALIDATION_FAILED');
    expect(calls).toHaveLength(0);
  });

  describe('question bank', () => {
    const QID = '01JTESTQVEST10N00000000000';
    const stem = { en: 'What is 2+2?', sv: 'Vad är 2+2?' };
    const qRow = (over: Record<string, unknown> = {}) => ({
      question_id: QID, version: 1, type: 'numeric', stem, answer_key: 4, tolerance: '0.01', units: null, symbolic_form: null, rubric: null, solution: null, options: null, created_at: T, ...over,
    });

    it('keeps a student identity out', async () => {
      const student = { adminId: '01JTESTSTVDENTA00000000000', groups: [] } as AdminIdentity;
      const { port, calls } = setup();
      expect(await code(port.listQuestions(student, page))).toBe('FORBIDDEN');
      expect(await code(port.getQuestion(student, ITEM))).toBe('FORBIDDEN');
      expect(await code(port.createQuestion(student, { type: 'tf', stem, answerKey: true }))).toBe('FORBIDDEN');
      expect(await code(port.updateQuestion(student, QID, { type: 'tf', stem, answerKey: true }))).toBe('FORBIDDEN');
      expect(calls).toHaveLength(0);
    });

    it('is 404 for a question that does not exist', async () => {
      expect(await code(setup().port.getQuestion(EDITOR, QID))).toBe('NOT_FOUND');
    });

    it('creates version 1 and returns the contract shape', async () => {
      const { port, calls } = setup((text) => (text.includes('insert into content.questions') ? [qRow()] : []));
      const q = await port.createQuestion(EDITOR, { type: 'numeric', stem, answerKey: 4, tolerance: 0.01 });
      expect(q).toEqual({ questionId: QID, version: 1, type: 'numeric', stem, answerKey: 4, tolerance: 0.01, updatedAt: '2026-12-12T10:00:00Z' });
      expect(calls[0]?.values[1]).toBe(1);
      expect(calls[0]?.values[9]).toBe(EDITOR.adminId);
    });

    it('saves an optional bilingual solution and returns it', async () => {
      const solution = { en: '$2+2=4$', sv: '$2+2=4$' };
      const { port, calls } = setup((text) => (text.includes('insert into content.questions') ? [qRow({ solution })] : []));
      expect((await port.createQuestion(EDITOR, { type: 'numeric', stem, answerKey: 4, solution })).solution).toEqual(solution);
      expect(calls[0]?.values[10]).toEqual(solution);
      const none = setup((text) => (text.includes('insert into content.questions') ? [qRow()] : []));
      expect(await none.port.createQuestion(EDITOR, { type: 'numeric', stem, answerKey: 4 })).not.toHaveProperty('solution');
      expect(none.calls[0]?.values[10]).toBeNull();
    });

    it('refuses unsafe markup in a solution', async () => {
      const { port, calls } = setup();
      const solution = { en: 'ok', sv: '[x](javascript:alert(1))' };
      expect(await code(port.createQuestion(EDITOR, { type: 'tf', stem, answerKey: true, solution }))).toBe('VALIDATION_FAILED');
      expect(calls).toHaveLength(0);
    });

    it('refuses a tolerance, also 0, and units on a symbolic question by field, and takes both on a numeric one', async () => {
      const { port, calls } = setup((text) => (text.includes('insert into content.questions') ? [qRow({ units: 'm' })] : []));
      const symbolic = { type: 'symbolic' as const, stem, answerKey: 'sqrt(2)' };
      const message = 'Not for a symbolic question';
      for (const [fields, paths] of [[{ tolerance: 0 }, ['tolerance']], [{ units: 'm' }, ['units']], [{ tolerance: 0.1, units: 'm' }, ['tolerance', 'units']]] as const) {
        const refused = { code: 'VALIDATION_FAILED', extra: { errors: paths.map((path) => ({ path, message })) } };
        await expect(port.createQuestion(EDITOR, { ...symbolic, ...fields })).rejects.toMatchObject(refused);
        await expect(port.updateQuestion(EDITOR, QID, { ...symbolic, ...fields })).rejects.toMatchObject(refused);
      }
      expect(calls).toHaveLength(0);
      await port.createQuestion(EDITOR, symbolic);
      expect(await port.createQuestion(EDITOR, { type: 'numeric', stem, answerKey: 4, tolerance: 0.01, units: 'm' })).toMatchObject({ tolerance: 0.01, units: 'm' });
    });

    it('checks the answer key against the type, and needs a rubric for AI grading', async () => {
      const { port, calls } = setup();
      for (const input of [
        { type: 'mc' as const, stem, answerKey: [], options: ['a', 'b'] },
        { type: 'mc' as const, stem, answerKey: ['a'] },
        { type: 'mc' as const, stem, answerKey: ['c'], options: ['a', 'b'] },
        { type: 'mc' as const, stem, answerKey: ['a', 'b'], options: ['a', 'b'] },
        { type: 'mc' as const, stem, answerKey: [], options: ['a', 'b'] },
        { type: 'mc' as const, stem, answerKey: ['a'], options: ['a', 'a'] },
        { type: 'mc' as const, stem, answerKey: ['a'], options: ['a', '<img src=x>'] },
        { type: 'numeric' as const, stem, answerKey: 4, options: ['4', '5'] },
        { type: 'tf' as const, stem, answerKey: 'yes' },
        { type: 'numeric' as const, stem, answerKey: '4' },
        { type: 'symbolic' as const, stem, answerKey: '' },
        { type: 'aiGraded' as const, stem, answerKey: null },
        { type: 'tf' as const, stem: { en: '<img src=x>', sv: 'ok' }, answerKey: true },
      ]) {
        expect(await code(port.createQuestion(EDITOR, input))).toBe('VALIDATION_FAILED');
      }
      expect(calls).toHaveLength(0);
    });

    /** The latest question version, the items it backs, the lessons of the course and the inserted question row. */
    const bank = (latest: Record<string, unknown> | undefined, items: Record<string, unknown>[], lessons: Record<string, unknown>[] = []) =>
      setup((text) =>
        text.startsWith('select version, type, stem')
          ? latest === undefined ? [] : [{ type: 'numeric', stem, ...latest }]
          : text.includes('where coalesce(i.question_id, i.id) = $1')
            ? items
            : text.includes("item_type = 'lesson'")
              ? lessons
              : text.includes('insert into content.questions')
                ? [qRow({ version: Number(latest?.['version'] ?? 0) + 1 })]
                : text.includes('from content.items i') ? [itemRow({ item_type: 'exercise', question_id: QID })] : [],
      );
    const LESSON = '01JTEST1ESS0N0000000000000';
    const examItem = { id: QID, item_type: 'examQuestion', course_id: COURSE, premium: true, topic_ids: ['t1'], latest: 2, lesson_id: null };
    const exerciseItem = { id: ITEM, item_type: 'exercise', course_id: COURSE, premium: false, topic_ids: ['t1'], latest: 2, lesson_id: LESSON };

    it('refuses item fields on a question without that item, writing nothing', async () => {
      const { port, calls } = setup();
      expect(await code(port.createQuestion(EDITOR, { type: 'tf', stem, answerKey: true, premium: true }))).toBe('VALIDATION_FAILED');
      expect(await code(port.createQuestion(EDITOR, { type: 'tf', stem, answerKey: true, lessonId: LESSON }))).toBe('VALIDATION_FAILED');
      expect(calls).toHaveLength(0);
      const bankOnly = bank({ version: 1, type: 'tf' }, []);
      expect(await code(bankOnly.port.updateQuestion(EDITOR, QID, { type: 'tf', stem, answerKey: true, topicIds: [QID] }))).toBe('VALIDATION_FAILED');
      expect(bankOnly.calls.some((c) => c.text.includes('insert into'))).toBe(false);
      const examOnly = bank({ version: 2 }, [examItem]);
      for (const extra of [{ lessonId: LESSON }, { position: 1 }]) {
        expect(await code(examOnly.port.updateQuestion(EDITOR, QID, { type: 'numeric', stem, answerKey: 4, ...extra }))).toBe('VALIDATION_FAILED');
      }
      expect(examOnly.calls.some((c) => c.text.includes('insert into'))).toBe(false);
    });

    it('says that an exercise has random numbers instead of its stem, on every way in, and leaves the exam question alone', async () => {
      const variables = [{ name: 'a', min: 2, max: 9, step: 1 }];
      const text = { en: 'Double {{a}}', sv: 'Dubbla {{a}}' };
      const question = { type: 'numeric' as const, stem: text, answerKey: '2*a', variables };
      const bodies = (calls: { text: string; values: readonly unknown[] }[]) => calls.filter((c) => c.text.includes('insert into content.item_versions')).map((c) => JSON.parse(c.values[4] as string) as object);
      const both = bank({ version: 2, stem: text, variables }, [exerciseItem, examItem]);
      await both.port.updateQuestion(EDITOR, QID, question);
      expect(bodies(both.calls)).toEqual([expect.objectContaining({ lessonId: LESSON, randomNumbers: true }), { topicIds: ['t1'] }]);
      both.calls.length = 0;
      await both.port.updateQuestion(EDITOR, QID, { type: 'numeric', stem, answerKey: 4 });
      expect(JSON.stringify(bodies(both.calls))).not.toContain('randomNumbers');
      const attached = bank({ version: 2, stem: text, variables }, [examItem], [{ topic_ids: ['t1'] }]);
      await attached.port.attachItem(EDITOR, QID, { itemType: 'exercise', lessonId: LESSON });
      expect(bodies(attached.calls)).toEqual([expect.objectContaining({ randomNumbers: true })]);
      expect(JSON.stringify([...bodies(both.calls), ...bodies(attached.calls)])).not.toMatch(/variables|\{\{/);
    });

    it('saves the next version of a bank-only question under a per-question lock, with no item versions', async () => {
      const { port, calls } = bank({ version: 3 }, []);
      expect((await port.updateQuestion(EDITOR, QID, { type: 'numeric', stem, answerKey: 5 })).version).toBe(4);
      expect(calls[0]?.text).toContain('pg_advisory_xact_lock');
      expect(calls.find((c) => c.text.includes('insert into content.questions'))?.values[1]).toBe(4);
      expect(calls.some((c) => c.text.includes('insert into content.item_versions'))).toBe(false);
    });

    it('writes version N of an exam question and both locales of its item together, so they cannot drift (ADR-0045)', async () => {
      const { port, calls } = bank({ version: 3 }, [{ ...examItem, latest: 5 }]);
      const topicIds = ['01JTESTT0P1C00000000000000'];
      await port.updateQuestion(EDITOR, QID, { type: 'numeric', stem, answerKey: 5, topicIds });
      const items = calls.find((c) => c.text.includes('insert into content.item_versions'));
      expect(items?.text).toContain("unnest(array['en', 'sv'])");
      expect(items?.values).toEqual([QID, 6, JSON.stringify(stem), EDITOR.adminId, JSON.stringify({ topicIds })]);
      expect(calls.find((c) => c.text.includes('insert into content.questions'))?.values[1]).toBe(6);
      // The live item keeps its topics until version 6 is published.
      expect(calls.filter((c) => c.text.includes('update content.items')).map((c) => [c.text.includes('topic_ids'), c.values])).toEqual([[false, [QID, null]]]);
    });

    describe('exercises (ADR-0049)', () => {
      const versions = (calls: { text: string; values: readonly unknown[] }[]) =>
        calls.filter((c) => c.text.includes('insert into content.item_versions')).map((c) => [c.values[0], c.values[1], c.values[4]]);

      it('writes version N of every item the question backs; the exercise keeps its lesson', async () => {
        const { port, calls } = bank({ version: 2 }, [examItem, exerciseItem]);
        await port.updateQuestion(EDITOR, QID, { type: 'numeric', stem, answerKey: 4, premium: false });
        expect(versions(calls)).toEqual([[QID, 3, JSON.stringify({ topicIds: ['t1'] })], [ITEM, 3, JSON.stringify({ topicIds: ['t1'], type: 'numeric', lessonId: LESSON })]]);
        expect(calls.find((c) => c.text.includes('update content.items i set premium'))?.text).toContain('where coalesce(i.question_id, i.id) = $1');
        expect(calls.some((c) => c.text.includes('set position'))).toBe(false);
      });

      it('reorders at once on a position alone, and saves a position with a new lesson for that version to publish', async () => {
        const alone = bank({ version: 2 }, [exerciseItem]);
        await alone.port.updateQuestion(EDITOR, QID, { type: 'numeric', stem, answerKey: 4, position: 3 });
        expect(alone.calls.find((c) => c.text.includes('set position'))?.values).toEqual([ITEM, 3]);
        const OTHER = '01JTEST1ESS0N000000000000B';
        const moved = bank({ version: 2 }, [exerciseItem], [{ topic_ids: [] }]);
        await moved.port.updateQuestion(EDITOR, QID, { type: 'numeric', stem, answerKey: 4, lessonId: OTHER, position: 0 });
        expect(moved.calls.some((c) => c.text.includes('set position'))).toBe(false);
        expect(versions(moved.calls)).toEqual([[ITEM, 3, JSON.stringify({ topicIds: ['t1'], type: 'numeric', lessonId: OTHER, position: 0 })]]);
        const elsewhere = bank({ version: 2 }, [exerciseItem], []);
        expect(await code(elsewhere.port.updateQuestion(EDITOR, QID, { type: 'numeric', stem, answerKey: 4, lessonId: OTHER }))).toBe('VALIDATION_FAILED');
        expect(elsewhere.calls.some((c) => c.text.includes('insert into'))).toBe(false);
      });

      it('creates an exercise in a lesson of the course, defaulting to the lesson topics, at version 1', async () => {
        const { port, calls } = setup((text) =>
          text.includes('from content.courses c') ? [courseRow()] : text.includes("item_type = 'lesson'") ? [{ topic_ids: ['t1'] }] : text.includes('insert into content.questions') ? [qRow()] : [],
        );
        await port.createExercise(EDITOR, COURSE, { type: 'numeric', stem, answerKey: 4, lessonId: LESSON });
        const item = calls.find((c) => c.text.includes('insert into content.items'));
        const id = item?.values[0];
        expect(item?.values).toEqual([id, COURSE, 'exercise', id, false, ['t1'], EDITOR.adminId, null, LESSON]);
        expect(versions(calls)).toEqual([[id, 1, JSON.stringify({ topicIds: ['t1'], type: 'numeric', lessonId: LESSON })]]);
        expect(calls.find((c) => c.text.includes('insert into content.questions'))?.values.slice(0, 2)).toEqual([id, 1]);
      });

      it('stores mc options on the question and copies them into every exercise version, created, saved or attached', async () => {
        const options = ['$0$', '$1$'];
        const mc = { type: 'mc' as const, stem, answerKey: ['$0$'], options };
        const created = setup((text) =>
          text.includes('from content.courses c') ? [courseRow()] : text.includes("item_type = 'lesson'") ? [{ topic_ids: ['t1'] }] : text.includes('insert into content.questions') ? [qRow({ type: 'mc', answer_key: ['$0$'], options })] : [],
        );
        expect((await created.port.createExercise(EDITOR, COURSE, { ...mc, lessonId: LESSON })).options).toEqual(options);
        expect(created.calls.find((c) => c.text.includes('insert into content.questions'))?.values[11]).toBe(JSON.stringify(options));
        expect(versions(created.calls)[0]?.[2]).toBe(JSON.stringify({ topicIds: ['t1'], type: 'mc', lessonId: LESSON, options }));
        const saved = bank({ version: 2, type: 'mc' }, [examItem, exerciseItem]);
        await saved.port.updateQuestion(EDITOR, QID, mc);
        expect(versions(saved.calls).map((v) => v[2])).toEqual([JSON.stringify({ topicIds: ['t1'] }), JSON.stringify({ topicIds: ['t1'], type: 'mc', lessonId: LESSON, options })]);
        const attached = bank({ version: 4, type: 'mc', options }, [examItem], [{ topic_ids: [] }]);
        await attached.port.attachItem(EDITOR, QID, { itemType: 'exercise', lessonId: LESSON });
        expect(versions(attached.calls)[0]?.[2]).toBe(JSON.stringify({ topicIds: ['t1'], type: 'mc', lessonId: LESSON, options }));
      });

      it('refuses a lesson of another course, and no topics anywhere, writing nothing', async () => {
        const input = { type: 'numeric' as const, stem, answerKey: 4, lessonId: LESSON };
        const course = (lessons: Record<string, unknown>[]) =>
          setup((text) => (text.includes('from content.courses c') ? [courseRow()] : text.includes("item_type = 'lesson'") ? lessons : []));
        const elsewhere = course([]);
        expect(await code(elsewhere.port.createExercise(EDITOR, COURSE, { ...input, topicIds: ['t1'] }))).toBe('VALIDATION_FAILED');
        const untagged = course([{ topic_ids: [] }]);
        expect(await code(untagged.port.createExercise(EDITOR, COURSE, input))).toBe('VALIDATION_FAILED');
        expect([...elsewhere.calls, ...untagged.calls].some((c) => c.text.includes('insert into'))).toBe(false);
      });

      it('attaches the missing item in the course of the existing one, copying topics and premium, at the latest version', async () => {
        const asExercise = bank({ version: 4 }, [examItem], [{ topic_ids: [] }]);
        expect(await asExercise.port.attachItem(EDITOR, QID, { itemType: 'exercise', lessonId: LESSON, position: 2 })).toMatchObject({ itemType: 'exercise', questionId: QID });
        const item = asExercise.calls.find((c) => c.text.includes('insert into content.items'));
        const id = item?.values[0];
        expect(id).not.toBe(QID);
        expect(item?.values.slice(1)).toEqual([COURSE, 'exercise', QID, true, ['t1'], EDITOR.adminId, 2, LESSON]);
        expect(versions(asExercise.calls)).toEqual([[id, 4, JSON.stringify({ topicIds: ['t1'], type: 'numeric', lessonId: LESSON })]]);
        const asExam = bank({ version: 4 }, [exerciseItem]);
        await asExam.port.attachItem(EDITOR, QID, { itemType: 'examQuestion' });
        expect(asExam.calls.find((c) => c.text.includes('insert into content.items'))?.values.slice(1, 6)).toEqual([COURSE, 'examQuestion', QID, false, ['t1']]);
        expect(versions(asExam.calls)[0]?.slice(1)).toEqual([4, JSON.stringify({ topicIds: ['t1'] })]);
      });

      it('409s a second item of a type and a question without items, 400s a lesson of another course, 404s an unknown question', async () => {
        const cases: [ReturnType<typeof bank>, 'exercise' | 'examQuestion', string][] = [
          [bank({ version: 1 }, [examItem]), 'examQuestion', 'CONFLICT'],
          [bank({ version: 1 }, []), 'examQuestion', 'CONFLICT'],
          [bank({ version: 1 }, [examItem], []), 'exercise', 'VALIDATION_FAILED'],
          [bank(undefined, []), 'examQuestion', 'NOT_FOUND'],
        ];
        for (const [{ port, calls }, itemType, expected] of cases) {
          const target = itemType === 'exercise' ? { itemType, lessonId: LESSON } : { itemType };
          expect(await code(port.attachItem(EDITOR, QID, target))).toBe(expected);
          expect(calls.some((c) => c.text.includes('insert into'))).toBe(false);
        }
        expect(await code(setup().port.attachItem({ adminId: EDITOR.adminId, groups: ['cms-reviewer'] }, QID, { itemType: 'examQuestion' }))).toBe('FORBIDDEN');
      });
    });

    describe('createExamQuestion', () => {
      const COURSE_ID = COURSE;
      const input = { type: 'numeric' as const, stem, answerKey: 4, topicIds: ['01JTESTT0P1C00000000000000'], premium: true };

      it('creates the question, its examQuestion item and draft versions 1 in both locales in one transaction', async () => {
        const { port, calls } = setup((text) =>
          text.includes('from content.courses c') ? [courseRow()] : text.includes('insert into content.questions') ? [qRow()] : [],
        );
        const q = await port.createExamQuestion(EDITOR, COURSE_ID, input);
        expect(q.version).toBe(1);
        const item = calls.find((c) => c.text.includes('insert into content.items'));
        const id = item?.values[0];
        expect(item?.values).toEqual([id, COURSE_ID, 'examQuestion', id, true, input.topicIds, EDITOR.adminId, null, null]);
        expect(calls.find((c) => c.text.includes('insert into content.item_versions'))?.values.slice(0, 2)).toEqual([id, 1]);
        expect(calls.find((c) => c.text.includes('insert into content.questions'))?.values.slice(0, 2)).toEqual([id, 1]);
        expect(new Set(calls.map((c) => c.actor.kind))).toEqual(new Set(['system']));
      });

      it('refuses a student, an unknown course and a bad answer key', async () => {
        const student = { adminId: '01JTESTSTVDENTA00000000000', groups: [] } as AdminIdentity;
        expect(await code(setup().port.createExamQuestion(student, COURSE_ID, input))).toBe('FORBIDDEN');
        const none = setup();
        expect(await code(none.port.createExamQuestion(EDITOR, COURSE_ID, input))).toBe('NOT_FOUND');
        expect(none.calls.some((c) => c.text.includes('insert into'))).toBe(false);
        expect(await code(setup().port.createExamQuestion(EDITOR, COURSE_ID, { ...input, answerKey: 'four' }))).toBe('VALIDATION_FAILED');
      });
    });

    it('stores a rule and typical errors with the question, and puts only the size of the matrix in the exercise version', async () => {
      const answerRule = { kind: 'basis' as const };
      const typicalErrors = [{ answer: '2|1', feedback: { en: 'Look at $x$.', sv: 'Se på $x$.' } }];
      const input = { type: 'symbolic' as const, stem, answerKey: '1|2', answerRule, typicalErrors };
      for (const [item, grid] of [[exerciseItem, { rows: 2, cols: 1 }], [examItem, undefined]] as const) {
        const { port, calls } = bank({ version: 1, type: 'symbolic' }, [item]);
        await port.updateQuestion(EDITOR, QID, input);
        expect(calls.find((c) => c.text.includes('insert into content.questions'))?.values.slice(15)).toEqual([JSON.stringify(answerRule), JSON.stringify(typicalErrors)]);
        const body = String(calls.find((c) => c.text.includes('insert into content.item_versions'))?.values.at(-1));
        expect((JSON.parse(body) as { grid?: unknown }).grid).toEqual(grid);
        expect(body).not.toMatch(/basis|typical|Look at|2\|1/);
      }
      const without = bank({ version: 1, type: 'symbolic' }, [exerciseItem]);
      await without.port.updateQuestion(EDITOR, QID, { type: 'symbolic', stem, answerKey: 'x' });
      expect(without.calls.find((c) => c.text.includes('insert into content.questions'))?.values.slice(15)).toEqual([null, null]);
      expect(String(without.calls.find((c) => c.text.includes('insert into content.item_versions'))?.values.at(-1))).not.toContain('grid');

      for (const [over, path] of [
        [{ answerKey: '0|0' }, 'answerKey'],
        [{ answerRule: { kind: 'antiderivative', variable: 'x' } }, 'answerRule'],
        [{ typicalErrors: [{ ...typicalErrors[0], answer: '1|2' }] }, 'typicalErrors.0.answer'],
        [{ typicalErrors: [...typicalErrors, { answer: '3|1', feedback: { en: 'Not ${{a}}$', sv: 'ok' } }] }, 'typicalErrors.1.feedback.en'],
        [{ typicalErrors: [{ answer: '2|1', feedback: { en: 'ok', sv: '<img src=x>' } }] }, 'typicalErrors[0].feedback.sv'],
      ] as const) {
        const { port, calls } = bank({ version: 1, type: 'symbolic' }, [exerciseItem]);
        await expect(port.updateQuestion(EDITOR, QID, { ...input, ...over } as typeof input)).rejects.toMatchObject({ code: 'VALIDATION_FAILED', extra: { errors: [expect.objectContaining({ path })] } });
        expect(calls.some((c) => c.text.includes('insert into'))).toBe(false);
      }
    });

    describe('random numbers (LRN-04b)', () => {
      const variables = [{ name: 'a', min: 2, max: 4, step: 1 }];
      const random = { type: 'numeric' as const, stem: { en: 'Halve ${{a}}$.', sv: 'Halvera ${{a}}$.' }, answerKey: 'a/2', solution: { en: '{{a/2}}', sv: '{{a/2}}' }, units: 'm', variables };

      it('stores them, null for a question without them, and refuses a key or a text that does not fit them', async () => {
        const stored = async (input: Parameters<ReturnType<typeof bank>['port']['updateQuestion']>[2], type = 'numeric') => {
          const { port, calls } = bank({ version: 1, type }, [examItem]);
          await port.updateQuestion(EDITOR, QID, input);
          return calls.find((c) => c.text.includes('insert into content.questions'))?.values;
        };
        const values = await stored(random);
        expect([values?.[4], values?.[12]]).toEqual([JSON.stringify('a/2'), JSON.stringify(variables)]);
        expect((await stored({ type: 'numeric', stem, answerKey: 4 }))?.[12]).toBeNull();
        expect((await stored({ type: 'symbolic', stem: random.stem, answerKey: 'a*x', variables }, 'symbolic'))?.[12]).toBe(JSON.stringify(variables));

        for (const [over, path] of [[{ answerKey: 'a/3' }, 'answerKey'], [{ solution: { en: '{{a/2}}', sv: '{{b}}' } }, 'solution.sv'], [{ variables: [{ ...variables[0], step: 0 }] }, 'variables.0']] as const) {
          const { port, calls } = bank({ version: 1 }, [examItem]);
          await expect(port.updateQuestion(EDITOR, QID, { ...random, ...over } as typeof random)).rejects.toMatchObject({ code: 'VALIDATION_FAILED', extra: { errors: expect.arrayContaining([expect.objectContaining({ path })]) as unknown } });
          expect(calls.some((c) => c.text.includes('insert into'))).toBe(false);
        }
        expect(await code(bank({ version: 1 }, [examItem]).port.updateQuestion(EDITOR, QID, { type: 'numeric', stem, answerKey: '4' }))).toBe('VALIDATION_FAILED');
      });

      it.each([
        ['an emptied field, with the key left as an expression', { ...random, variables: undefined }, ['stem.en', 'stem.sv'], '{{a}}'],
        ['a field that was never filled in', { type: 'symbolic' as const, stem: { en: 'Expand ${{ab}}x$', sv: 'Utveckla ${{ab}}x$' }, answerKey: '2*x' }, ['stem.en', 'stem.sv'], '{{ab}}'],
        ['only the solution', { type: 'numeric' as const, stem, answerKey: 4, solution: { en: 'It is {{ a }}.', sv: 'Det är {{ a }}.' } }, ['solution.en', 'solution.sv'], '{{ a }}'],
        ['only one language', { type: 'numeric' as const, stem: { en: 'Compute 4.', sv: 'Beräkna {{a}}.' }, answerKey: 4 }, ['stem.sv'], '{{a}}'],
        ['LaTeX in double braces', { type: 'numeric' as const, stem: { en: '$\\frac{{x}}{2}$', sv: '$1$' }, answerKey: 4 }, ['stem.en'], '{{x}}'],
      ])('refuses a placeholder without random numbers on every way in: %s', async (_case, given, paths, placeholder) => {
        const input = JSON.parse(JSON.stringify(given)) as Omit<Parameters<ReturnType<typeof bank>['port']['createExamQuestion']>[2], 'topicIds'>;
        const errors = paths.map((path) => ({ path, placeholder, message: expect.stringContaining(`or write ${placeholder.slice(1, -1)}`) as string }));
        const { port, calls } = bank({ version: 1, type: input.type }, [examItem]);
        const refused = { code: 'VALIDATION_FAILED', extra: { errors } };
        await expect(port.updateQuestion(EDITOR, QID, input)).rejects.toMatchObject(refused);
        await expect(port.createQuestion(EDITOR, input)).rejects.toMatchObject(refused);
        await expect(port.createExamQuestion(EDITOR, COURSE, { ...input, topicIds: ['t1'] })).rejects.toMatchObject(refused);
        await expect(port.createExercise(EDITOR, COURSE, { ...input, lessonId: LESSON })).rejects.toMatchObject(refused);
        expect(() => questionExamples(input)).toThrow(ProblemError);
        expect(calls.some((c) => c.text.includes('insert into'))).toBe(false);
      });

      it('checks the questions of a course file before it opens a transaction, so that no other save waits', async () => {
        const topics = [{ en: 'Halves', sv: 'Halvor' }];
        const lesson = { title: stem, versions: { en: { body: 'x' }, sv: { body: 'x' } } };
        for (const [file, path] of [
          [{ examQuestions: [{ ...random, topics }, { ...random, answerKey: 'a/3', topics }] }, 'examQuestions.1.answerKey'],
          [{ lesson, exercises: [{ ...random, answerKey: 'a/3', topics }] }, 'exercises.0.answerKey'],
        ] as const) {
          const { port, calls } = setup();
          await expect(port.importFile(EDITOR, COURSE, file as unknown as Parameters<typeof port.importFile>[2])).rejects.toMatchObject({ code: 'VALIDATION_FAILED', extra: { errors: [{ path }] } });
          expect(calls).toEqual([]);
        }
      });

      it('saves ordinary LaTeX with nested braces, and a {{name}} in a type that never has random numbers', async () => {
        for (const [type, answerKey, text] of [['numeric', 4, '$\\frac{x^{2}}{{2}}$ and $\\sqrt{x^{a}}$'], ['tf', true, 'Is ${{x}} > 0$?']] as const) {
          const { port, calls } = bank({ version: 1, type }, [examItem]);
          await port.updateQuestion(EDITOR, QID, { type, stem: { en: text, sv: text }, answerKey });
          expect(calls.some((c) => c.text.includes('insert into content.questions'))).toBe(true);
        }
      });

      it('draws up to three different examples as a student sees them, all of them when there are few', () => {
        const all = questionExamples(random).sort((x, y) => x.answer.en.localeCompare(y.answer.en));
        expect(all).toEqual([
          { stem: { en: 'Halve ${2}$.', sv: 'Halvera ${2}$.' }, answer: { en: '1 m', sv: '1 m' }, solution: { en: '1', sv: '1' } },
          { stem: { en: 'Halve ${3}$.', sv: 'Halvera ${3}$.' }, answer: { en: '1.5 m', sv: '1,5 m' }, solution: { en: '1.5', sv: '1,5' } },
          { stem: { en: 'Halve ${4}$.', sv: 'Halvera ${4}$.' }, answer: { en: '2 m', sv: '2 m' }, solution: { en: '2', sv: '2' } },
        ]);
        expect(questionExamples({ ...random, variables: [{ name: 'a', min: 2, max: 3, step: 1 }] })).toHaveLength(2);
        expect(questionExamples({ type: 'numeric', stem, answerKey: 4 })).toEqual([]);
        expect(() => questionExamples({ ...random, answerKey: 'b' })).toThrow(ProblemError);
      });
    });

    it('refuses a type change and an unknown question', async () => {
      const typed = bank({ version: 1 }, []);
      expect(await code(typed.port.updateQuestion(EDITOR, QID, { type: 'tf', stem, answerKey: true }))).toBe('CONFLICT');
      expect(await code(setup().port.updateQuestion(EDITOR, QID, { type: 'tf', stem, answerKey: true }))).toBe('NOT_FOUND');
    });

    it('lists the latest version of each question, paged by id', async () => {
      const { port, calls } = setup(() => [qRow({ question_id: '01JTESTQVEST10N0000000000B' }), qRow()]);
      const result = await port.listQuestions(EDITOR, { cursor: undefined, limit: 1 });
      expect(result.items).toHaveLength(1);
      expect(result.nextCursor).not.toBeNull();
      expect(calls[0]?.text).toContain('distinct on (question_id)');
    });
  });

  describe('topics', () => {
    it('creates a topic of the course under a new ID and renames it', async () => {
      const { port, calls } = setup((text) => (text.includes('from content.courses c') ? [courseRow()] : text.startsWith('update content.topics') ? [{ builds_on: ['T0'], book_sections: [] }] : []));
      const { topicId } = await port.createTopic(EDITOR, COURSE, { title });
      expect(calls.find((c) => c.text.startsWith('insert into content.topics'))?.values).toEqual([topicId, COURSE, title, EDITOR.adminId, [], '[]']);
      calls.length = 0;
      expect(await port.renameTopic(EDITOR, COURSE, ITEM, { title })).toEqual({ topicId: ITEM, title, buildsOn: ['T0'], bookSections: [] });
      // One update, which keeps the links.
      expect(calls.map((c) => c.values)).toEqual([[COURSE, ITEM, title, null, null]]);
    });

    it('404s an unknown course and a topic of another course, and refuses markup in a name', async () => {
      const { port, calls } = setup();
      expect(await code(port.createTopic(EDITOR, COURSE, { title }))).toBe('NOT_FOUND');
      expect(await code(port.renameTopic(EDITOR, COURSE, ITEM, { title }))).toBe('NOT_FOUND');
      expect(await code(port.createTopic(EDITOR, COURSE, { title: { en: '<b>x</b>', sv: 'x' } }))).toBe('VALIDATION_FAILED');
      expect(calls.some((c) => c.text.includes('insert into'))).toBe(false);
    });

    it('points a topic to sections of books, each once, and then asks for a new catalogue', async () => {
      const section = (sectionId: string) => ({ bookId: 'a-book', sectionId, title: `1 ${sectionId}` });
      const { port, calls } = setup((text, values) =>
        text.includes('from content.courses c') ? [courseRow()] : text.startsWith('update content.topics') ? [{ builds_on: [], book_sections: JSON.parse(String(values[4])) as unknown }] : [],
      );
      const bookSections = [section('a'), section('b'), section('a')];
      const once = bookSections.slice(0, 2);
      expect(await port.createTopic(EDITOR, COURSE, { title, bookSections })).toMatchObject({ bookSections: once });
      expect(calls.some((c) => c.text.includes('pgmq.send'))).toBe(false);
      expect(await port.renameTopic(EDITOR, COURSE, ITEM, { title, bookSections })).toEqual({ topicId: ITEM, title, buildsOn: [], bookSections: once });
      expect(calls.at(-1)).toMatchObject({ text: expect.stringContaining("pgmq.send('content_publish'"), values: ['{"catalog":true}'] });
      expect(await port.renameTopic(EDITOR, COURSE, ITEM, { title, bookSections: [] })).toMatchObject({ bookSections: [] });

      const unknown = setup();
      expect(await code(unknown.port.renameTopic(EDITOR, COURSE, ITEM, { title, bookSections }))).toBe('NOT_FOUND');
      expect(unknown.calls.some((c) => c.text.includes('pgmq.send'))).toBe(false);
    });

    describe('that build on others', () => {
      const topic = (topicId: string, ...buildsOn: string[]) => ({ topicId, title: { en: `${topicId} en`, sv: `${topicId} sv` }, buildsOn });
      const A = '01JTESTT0P1C0000000000000A';
      const B = '01JTESTT0P1C0000000000000B';
      const C = '01JTESTT0P1C0000000000000C';
      const course = (...topics: ReturnType<typeof topic>[]) =>
        setup((text, values) =>
          text.startsWith('select chapters, updated_at') ? [{ chapters: [], updated_at: T }]
            : text.includes('from content.courses c') ? [courseRow({ topics })]
            : text.startsWith('update content.topics') ? [{ builds_on: values[3] ?? [] }] : [],
        );
      const refused = (message: unknown) => ({ code: 'VALIDATION_FAILED', extra: { errors: [{ path: 'buildsOn', message }] } });
      const wrote = (calls: { text: string }[]) => calls.some((c) => /insert into|update content/.test(c.text));

      it('sets the links of a new and of a saved topic, each once, after locking the course', async () => {
        const { port, calls } = course(topic(A), topic(B));
        expect(await port.createTopic(EDITOR, COURSE, { title, buildsOn: [A, B, A] })).toMatchObject({ title, buildsOn: [A, B] });
        calls.length = 0;
        expect(await port.renameTopic(EDITOR, COURSE, B, { title, buildsOn: [A, A] })).toEqual({ topicId: B, title, buildsOn: [A] });
        expect(calls[0]?.text).toContain('for update');
        expect(calls.at(-1)?.values).toEqual([COURSE, B, title, [A], null]);
      });

      it('removes the links with an empty list', async () => {
        const { port, calls } = course(topic(A), topic(B, A));
        expect(await port.renameTopic(EDITOR, COURSE, B, { title, buildsOn: [] })).toEqual({ topicId: B, title, buildsOn: [] });
        expect(calls.at(-1)?.values).toEqual([COURSE, B, title, [], null]);
      });

      it.each<[string, ReturnType<typeof topic>[], string, string]>([
        ['itself', [topic(A)], A, `"new sv / new en" builds on "new sv / new en"`],
        ['a topic that builds on it', [topic(A), topic(B, A)], B, `"new sv / new en" builds on "${B} sv / ${B} en" builds on "new sv / new en"`],
        ['one that builds on it through a third', [topic(A), topic(B, C), topic(C, A)], B, `"new sv / new en" builds on "${B} sv / ${B} en" builds on "${C} sv / ${C} en" builds on "new sv / new en"`],
      ])('refuses a topic that builds on %s, and names the cycle', async (_, topics, on, names) => {
        const { port, calls } = course(...topics);
        await expect(port.renameTopic(EDITOR, COURSE, A, { title: { en: 'new en', sv: 'new sv' }, buildsOn: [on] })).rejects.toMatchObject(refused(`A topic cannot build on itself, also not through others: ${names}`));
        expect(wrote(calls)).toBe(false);
      });

      it('names at most ten topics of a long cycle', async () => {
        const chain = Array.from({ length: 30 }, (_, i) => topic(`T${i}`, ...(i > 0 ? [`T${i - 1}`] : [])));
        const { port } = course(topic(A), { ...topic('T0', A) }, ...chain.slice(1));
        await expect(port.renameTopic(EDITOR, COURSE, A, { title, buildsOn: ['T29'] })).rejects.toMatchObject(refused(expect.stringMatching(/^[^"]*("[^"]+" builds on ){10}\.\.\.$/)));
      });

      it('refuses a topic of another course, and answers 404 for an unknown one, writing nothing', async () => {
        const { port, calls } = course(topic(A));
        const foreign = refused(`${FOREIGN_TOPIC} is not a topic of this course`);
        await expect(port.renameTopic(EDITOR, COURSE, A, { title, buildsOn: [FOREIGN_TOPIC] })).rejects.toMatchObject(foreign);
        await expect(port.createTopic(EDITOR, COURSE, { title, buildsOn: [FOREIGN_TOPIC] })).rejects.toMatchObject(foreign);
        expect(await code(port.renameTopic(EDITOR, COURSE, B, { title, buildsOn: [A] }))).toBe('NOT_FOUND');
        expect(wrote(calls)).toBe(false);
      });

      it('finds the shortest cycle of a topic, and passes over cycles it is not part of', () => {
        const links = new Map([['A', ['X', 'B', 'C']], ['B', ['C']], ['C', ['A']], ['X', ['Y']], ['Y', ['X']], ['D', ['X', 'A']]]);
        expect(topicCycle(links, 'A')).toEqual(['A', 'C', 'A']);
        expect(topicCycle(links, 'B')).toEqual(['B', 'C', 'A', 'B']);
        expect(topicCycle(links, 'D')).toBeUndefined();
        expect(topicCycle(links, 'unknown')).toBeUndefined();
      });
    });

    it('refuses a topic the course does not have, on every write that takes topics, writing nothing', async () => {
      const { port, calls } = setup((text) =>
        text.includes('from content.courses c') ? [courseRow()]
          : text.includes("item_type = 'lesson'") ? [{ topic_ids: [] }]
          : text.startsWith('select version, type, stem') ? [{ version: 1, type: 'numeric', stem: title }]
          : text.includes('where coalesce(i.question_id, i.id) = $1') ? [{ id: ITEM, item_type: 'examQuestion', course_id: COURSE, premium: false, topic_ids: [], latest: 1, lesson_id: null }]
          : text.includes('from content.items i') ? [itemRow({ item_type: 'examTemplate' })] : [],
      );
      const question = { type: 'numeric' as const, stem: title, answerKey: 1, topicIds: ['t1', FOREIGN_TOPIC] };
      const template = { title, durationSec: 3600, questionCount: 1, passRatio: 0.5, selection: { topicIds: [FOREIGN_TOPIC] } };
      const refused = (path: string) => ({ code: 'VALIDATION_FAILED', extra: { errors: [{ path, message: `${FOREIGN_TOPIC} is not a topic of this course` }] } });
      await expect(port.createExamQuestion(EDITOR, COURSE, question)).rejects.toMatchObject(refused('topicIds'));
      await expect(port.createExercise(EDITOR, COURSE, { ...question, lessonId: ITEM })).rejects.toMatchObject(refused('topicIds'));
      await expect(port.updateQuestion(EDITOR, ITEM, question)).rejects.toMatchObject(refused('topicIds'));
      await expect(port.createExamTemplate(EDITOR, COURSE, template)).rejects.toMatchObject(refused('selection.topicIds'));
      await expect(port.updateExamTemplate(EDITOR, ITEM, template)).rejects.toMatchObject(refused('selection.topicIds'));
      expect(calls.some((c) => /insert into|update content/.test(c.text))).toBe(false);
    });
  });

  describe('exam templates (ADR-0045)', () => {
    const REVIEWER: AdminIdentity = { adminId: '01JTESTREV1EWER00000000000', groups: ['cms-reviewer'] };
    const ctx = { correlationId: '01JTESTC0RRE1AT10N00000000' };
    const exam = { en: 'Final exam', sv: 'Sluttenta' };
    const write = { title: exam, durationSec: 3600, questionCount: 10, passRatio: 0.6 };
    const tRow = (over: Record<string, unknown> = {}) => ({
      template_id: ITEM, version: 1, course_id: COURSE, title: exam, duration_sec: 3600, question_count: 10, selection: {}, pass_ratio: '0.6',
      premium: false, created_at: T, ...over,
    });
    const templates = (item: Record<string, unknown> | undefined, template: Record<string, unknown>[] = [tRow()]) =>
      setup((text) =>
        text.includes('from content.courses c')
          ? [courseRow()]
          : text.includes('from content.items i') ? (item ? [itemRow({ item_type: 'examTemplate', ...item })] : [])
          : text.includes('from content.exam_templates t') ? template : [],
      );

    it('keeps students and reviewers out of authoring, touching nothing', async () => {
      const student = { adminId: '01JTESTSTVDENTA00000000000', groups: [] } as AdminIdentity;
      const { port, calls } = setup();
      for (const who of [student, REVIEWER]) {
        expect(await code(port.listExamTemplates(who, COURSE, page))).toBe('FORBIDDEN');
        expect(await code(port.createExamTemplate(who, COURSE, write))).toBe('FORBIDDEN');
        expect(await code(port.updateExamTemplate(who, ITEM, write))).toBe('FORBIDDEN');
      }
      expect(calls).toHaveLength(0);
    });

    it('creates the examTemplate item, its draft versions 1 in both locales and template version 1 in one transaction', async () => {
      const { port, calls } = templates(undefined, [tRow({ premium: true, selection: { types: ['tf'] } })]);
      const created = await port.createExamTemplate(EDITOR, COURSE, { ...write, premium: true, selection: { types: ['tf'] } });
      expect(created).toEqual({
        templateId: ITEM, version: 1, courseId: COURSE, title: exam, durationSec: 3600, questionCount: 10, selection: { types: ['tf'] }, passRatio: 0.6,
        premium: true, updatedAt: '2026-12-12T10:00:00Z',
      });
      const item = calls.find((c) => c.text.includes('insert into content.items'));
      const id = item?.values[0];
      expect(item?.values).toEqual([id, COURSE, true, exam, EDITOR.adminId]);
      expect(item?.text).toContain("'examTemplate'");
      expect(calls.find((c) => c.text.includes('insert into content.item_versions'))?.values).toEqual([id, 1, JSON.stringify(exam), EDITOR.adminId, null]);
      expect(calls.find((c) => c.text.includes('insert into content.exam_templates'))?.values).toEqual([
        id, 1, COURSE, exam, 3600, 10, '{"types":["tf"]}', 0.6, EDITOR.adminId,
      ]);
      expect(new Set(calls.map((c) => c.actor.kind))).toEqual(new Set(['system']));
    });

    it('stores an absent selection as all questions and premium as false', async () => {
      const { port, calls } = templates(undefined);
      await port.createExamTemplate(EDITOR, COURSE, write);
      expect(calls.find((c) => c.text.includes('insert into content.items'))?.values[2]).toBe(false);
      expect(calls.find((c) => c.text.includes('insert into content.exam_templates'))?.values[6]).toBe('{}');
    });

    it('refuses an unknown course, a malformed one and an unsafe title, writing nothing', async () => {
      const none = setup();
      expect(await code(none.port.createExamTemplate(EDITOR, COURSE, write))).toBe('NOT_FOUND');
      expect(await code(none.port.createExamTemplate(EDITOR, 'nope', write))).toBe('NOT_FOUND');
      expect(await code(none.port.createExamTemplate(EDITOR, COURSE, { ...write, title: { en: 'ok', sv: '<img src=x onerror=y>' } }))).toBe('VALIDATION_FAILED');
      expect(none.calls.some((c) => c.text.includes('insert into'))).toBe(false);
    });

    it('saves version N of the template and both item locales under the item lock, with premium only when sent', async () => {
      // The lateral in the locked read is stale after a concurrent save (3 here); the next version comes from a fresh read.
      const { port, calls } = setup((text) =>
        text.includes('from content.items i') ? [itemRow({ item_type: 'examTemplate', latest_version: 3, published_version: 3 })]
          : text.includes('max(version)') ? [{ next: 5 }]
          : text.includes('from content.exam_templates t') ? [tRow({ version: 5 })] : [],
      );
      expect((await port.updateExamTemplate(EDITOR, ITEM, write)).version).toBe(5);
      const lock = calls.findIndex((c) => c.text.includes('from content.items i'));
      expect(calls[lock]?.text).toContain('for update');
      expect(calls.findIndex((c) => c.text.includes('max(version)'))).toBeGreaterThan(lock);
      expect(calls.find((c) => c.text.includes('update content.items set title'))?.values).toEqual([ITEM, exam, null]);
      expect(calls.find((c) => c.text.includes('insert into content.item_versions'))?.values.slice(0, 2)).toEqual([ITEM, 5]);
      expect(calls.find((c) => c.text.includes('insert into content.exam_templates'))?.values.slice(0, 3)).toEqual([ITEM, 5, COURSE]);
    });

    it('404s an update of an unknown item or one that is not an exam template', async () => {
      expect(await code(templates(undefined).port.updateExamTemplate(EDITOR, ITEM, write))).toBe('NOT_FOUND');
      const lesson = setup((text) => (text.includes('from content.items i') ? [itemRow()] : []));
      expect(await code(lesson.port.updateExamTemplate(EDITOR, ITEM, write))).toBe('NOT_FOUND');
      expect(lesson.calls.some((c) => c.text.includes('insert into') || c.text.startsWith('update'))).toBe(false);
    });

    it('lists the latest version of each template, filtered by course and paged by ID', async () => {
      const rows = [tRow({ template_id: '01JTEST1TEM00000000000000C' }), tRow({ template_id: '01JTEST1TEM00000000000000B' }), tRow()];
      const { port, calls } = setup(() => rows);
      const result = await port.listExamTemplates(EDITOR, COURSE, { cursor: { id: '01JTEST1TEM00000000000000D' }, limit: 2 });
      expect(result.items.map((t) => t.templateId)).toEqual(['01JTEST1TEM00000000000000C', '01JTEST1TEM00000000000000B']);
      expect(result.nextCursor).not.toBeNull();
      expect(calls[0]?.text).toContain('distinct on (t.template_id)');
      expect(calls[0]?.values).toEqual([COURSE, '01JTEST1TEM00000000000000D', 3]);
      expect((await setup(() => []).port.listExamTemplates(EDITOR, undefined, page)).items).toEqual([]);
    });

    it('refuses a free-text draft: template versions come only from the template routes', async () => {
      const { port, calls } = templates({});
      expect(await code(port.createVersion(EDITOR, ITEM, { locale: 'sv', body: 'x', changeNote: 'n' }))).toBe('CONFLICT');
      expect(calls.some((c) => c.text.includes('insert into content.item_versions'))).toBe(false);
    });

    describe('publish', () => {
      const approved = (title: unknown[]) =>
        setup((text) =>
          text.includes('from content.publish_jobs')
            ? []
            : text.includes('from content.exam_templates')
              ? title
              : text.includes('from content.items i') ? [itemRow({ item_type: 'examTemplate' })] : text.includes('content.item_versions') ? [versionRow({ status: 'approved' })] : [],
        );

      it('queues a template version with a title in both locales; too few published questions do not block it', async () => {
        const { port, calls } = approved([{ title: exam }]);
        await port.publishVersion(REVIEWER, ITEM, 1, ctx);
        expect(calls.find((c) => c.text.includes('from content.exam_templates'))?.values).toEqual([ITEM, 1]);
        expect(calls.some((c) => c.text.includes('pgmq.send'))).toBe(true);
        expect(calls.some((c) => c.text.includes('from content.questions'))).toBe(false);
      });

      it('refuses a blank title locale or a missing template version with 409 extra.missing, queueing nothing', async () => {
        const cases: [unknown[], string[]][] = [
          [[{ title: { en: exam.en, sv: ' ' } }], ['title.sv']],
          [[{ title: { en: '', sv: '' } }], ['title.en', 'title.sv']],
          [[], ['title.en', 'title.sv', 'durationSec', 'questionCount', 'passRatio']],
        ];
        for (const [rows, missing] of cases) {
          const { port, calls } = approved(rows);
          const error = await port.publishVersion(REVIEWER, ITEM, 1, ctx).catch((e: unknown) => e);
          expect(error).toBeInstanceOf(ProblemError);
          expect(error).toMatchObject({ code: 'CONFLICT', extra: { missing } });
          expect(calls.some((c) => c.text.includes('insert into content.publish_jobs') || c.text.includes('pgmq.send'))).toBe(false);
        }
      });
    });
  });

  describe('preview', () => {
    it('renders the version body sanitised, with its widgets', async () => {
      const widgets = [{ type: 'steps', steps: [] }];
      const { port } = setup(() => [versionRow({ version: 2, body: { markdown: '# Hej $x^2$ <script>alert(1)</script>', widgets, changeNote: 'n' } })]);
      const preview = await port.previewVersion(EDITOR, ITEM, 2);
      expect(preview).toMatchObject({ itemId: ITEM, version: 2, widgets });
      expect(preview.html).toContain('<h1>');
      expect(preview.html).toContain('katex');
      expect(preview.html).not.toContain('<script>');
    });

    it('refuses a student and answers 404 for an unknown version', async () => {
      const student = { adminId: '01JTESTSTVDENTA00000000000', groups: [] } as AdminIdentity;
      expect(await code(setup().port.previewVersion(student, ITEM, 1))).toBe('FORBIDDEN');
      expect(await code(setup().port.previewVersion(EDITOR, ITEM, 1))).toBe('NOT_FOUND');
      expect(await code(setup().port.previewVersion(EDITOR, ITEM, 0))).toBe('NOT_FOUND');
    });
  });

  describe('asset upload URL', () => {
    const signed: unknown[][] = [];
    const port = createContentAdmin(fakeDb(() => []).db, undefined, async (...a) => (signed.push(a), 'https://storage.example.test/signed'), () => T);

    it('signs a server-chosen key for 5 minutes, bound to the type and size', async () => {
      signed.length = 0;
      const result = await port.createAssetUploadUrl(EDITOR, { contentType: 'image/svg+xml', sizeBytes: 2048, fileName: '../../etc/passwd' });
      expect(result).toEqual({ uploadUrl: 'https://storage.example.test/signed', assetKey: expect.stringMatching(/^cms\/[0-9A-HJKMNP-TV-Z]{26}\.svg$/), expiresAt: '2026-12-12T10:05:00Z' });
      expect(signed).toEqual([[result.assetKey, 'image/svg+xml', 2048, 300]]);
    });

    it('signs audio and video up to 50 MB', async () => {
      signed.length = 0;
      const video = await port.createAssetUploadUrl(EDITOR, { contentType: 'video/mp4', sizeBytes: 52_428_800 });
      const audio = await port.createAssetUploadUrl(EDITOR, { contentType: 'audio/mpeg', sizeBytes: 1 });
      expect(video.assetKey).toMatch(/^cms\/[0-9A-HJKMNP-TV-Z]{26}\.mp4$/);
      expect(audio.assetKey).toMatch(/\.mp3$/);
      expect(signed).toEqual([[video.assetKey, 'video/mp4', 52_428_800, 300], [audio.assetKey, 'audio/mpeg', 1, 300]]);
    });

    it('refuses types and sizes content-assets does not accept, and a student, without signing', async () => {
      signed.length = 0;
      expect(await code(port.createAssetUploadUrl(EDITOR, { contentType: 'text/html' as never, sizeBytes: 10 }))).toBe('VALIDATION_FAILED');
      expect(await code(port.createAssetUploadUrl(EDITOR, { contentType: 'video/mp4', sizeBytes: 52_428_801 }))).toBe('VALIDATION_FAILED');
      expect(await code(port.createAssetUploadUrl(EDITOR, { contentType: 'image/png', sizeBytes: 0 }))).toBe('VALIDATION_FAILED');
      const student = { adminId: '01JTESTSTVDENTA00000000000', groups: [] } as AdminIdentity;
      expect(await code(port.createAssetUploadUrl(student, { contentType: 'image/png', sizeBytes: 10 }))).toBe('FORBIDDEN');
      expect(signed).toEqual([]);
    });
  });
});
