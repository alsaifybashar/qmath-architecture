import { hasAdminGroup } from '@qmath/authz';
import type { AdminGroup, AdminIdentity } from '@qmath/authz';
import type { AdminComponents } from '@qmath/contracts/api';
import type { Sql } from '@qmath/events';
import { buildPage, problems, ulid } from '@qmath/server';
import type { Page } from '@qmath/server';
import type { ModuleDb } from '../../db.js';

type S = AdminComponents['schemas'];
export type CmsCourse = S['CmsCourse'];
export type CmsCourseInput = S['CmsCourseCreate'];
export type CmsLessonInput = S['CmsLessonCreate'];
export type CmsItem = S['CmsItem'];
export type CmsVersion = S['CmsVersion'];
export type CmsVersionInput = S['CmsVersionCreate'];
type CmsState = S['CmsState'];
type Bilingual = S['CmsCourse']['title'];

export interface PageRequest {
  cursor: Record<string, string | number> | undefined;
  limit: number;
}

/**
 * Content operations for the admin CMS (api.md §4.11), called only by admin route handlers inside `withAdmin`, which
 * has already verified the token, `aal2` and written the intent audit row, and has validated the request body against
 * admin.yaml. Each operation checks the role again, so a student identity (no admin groups) is refused here too.
 */
export interface ContentAdminPort {
  listCourses(admin: AdminIdentity, page: PageRequest): Promise<Page<CmsCourse>>;
  createCourse(admin: AdminIdentity, input: CmsCourseInput): Promise<CmsCourse>;
  getCourse(admin: AdminIdentity, courseId: string): Promise<CmsCourse>;
  updateCourse(admin: AdminIdentity, courseId: string, input: CmsCourseInput): Promise<CmsCourse>;
  createLesson(admin: AdminIdentity, courseId: string, input: CmsLessonInput): Promise<CmsItem>;
  getItem(admin: AdminIdentity, itemId: string): Promise<CmsItem>;
  listVersions(admin: AdminIdentity, itemId: string, page: PageRequest): Promise<Page<CmsVersion>>;
  /** Saves a new draft. Versions are numbered per item, across locales, so `/versions/{version}` names one row. */
  createVersion(admin: AdminIdentity, itemId: string, input: CmsVersionInput): Promise<CmsVersion>;
  getVersion(admin: AdminIdentity, itemId: string, version: number): Promise<CmsVersion>;
}

const EDITOR: readonly AdminGroup[] = ['cms-editor'];
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function assertEditor(admin: AdminIdentity): void {
  if (!ULID.test(admin.adminId) || !Array.isArray(admin.groups) || !hasAdminGroup(admin, EDITOR)) throw problems.forbidden();
}

function assertId(id: string): void {
  if (!ULID.test(id)) throw problems.notFound();
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

interface CourseRow {
  id: string;
  title: Bilingual | null;
  description: Bilingual | null;
  premium: boolean;
  chapters: CmsCourse['chapters'];
  updated_at: Date;
  published: boolean;
}

const COURSE_COLUMNS = `c.id, c.title, c.description, c.premium, c.chapters, c.updated_at,
  exists (select 1 from content.items i where i.course_id = c.id and i.published_version is not null
          and i.unpublished_at is null) as published`;

const toCourse = (r: CourseRow): CmsCourse => ({
  courseId: r.id,
  title: r.title ?? { en: '', sv: '' },
  ...(r.description ? { description: r.description } : {}),
  state: r.published ? 'published' : 'draft',
  premium: r.premium,
  chapters: r.chapters,
  updatedAt: iso(r.updated_at),
});

async function findCourse(tx: Sql, courseId: string): Promise<CourseRow> {
  const { rows } = await tx.query<CourseRow>(`select ${COURSE_COLUMNS} from content.courses c where c.id = $1 and c.archived_at is null`, [courseId]);
  if (!rows[0]) throw problems.notFound();
  return rows[0];
}

/** Every lesson a chapter lists must be a lesson of this course. */
async function assertChapterLessons(tx: Sql, courseId: string, chapters: CmsCourseInput['chapters']): Promise<void> {
  const ids = [...new Set((chapters ?? []).flatMap((c) => c.lessonIds))];
  if (ids.length === 0) return;
  const { rows } = await tx.query<{ id: string }>(
    `select id from content.items where id = any($1) and course_id = $2 and item_type = 'lesson'`,
    [ids, courseId],
  );
  const known = new Set(rows.map((r) => r.id));
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length > 0) {
    throw problems.validationFailed(missing.map((id) => ({ path: 'chapters', message: `${id} is not a lesson of this course` })));
  }
}

interface ItemRow {
  id: string;
  item_type: CmsItem['itemType'];
  course_id: string | null;
  title: Bilingual | null;
  published_version: number | null;
  unpublished_at: Date | null;
  latest_version: number | null;
  latest_status: string | null;
}

function itemState(r: ItemRow): CmsState {
  if (r.unpublished_at) return 'unpublished';
  if (r.published_version !== null) return 'published';
  return versionState(r.latest_status ?? 'draft');
}

/** `superseded` is internal: a version that was live and no longer is. */
const versionState = (status: string): CmsState => (status === 'superseded' ? 'unpublished' : (status as CmsState));

const toItem = (r: ItemRow): CmsItem => ({
  itemId: r.id,
  itemType: r.item_type,
  ...(r.course_id ? { courseId: r.course_id } : {}),
  ...(r.title ? { title: r.title } : {}),
  state: itemState(r),
  ...(r.latest_version !== null ? { latestVersion: r.latest_version } : {}),
  ...(r.published_version !== null ? { publishedVersion: r.published_version } : {}),
});

async function findItem(tx: Sql, itemId: string, lock = false): Promise<ItemRow> {
  const { rows } = await tx.query<ItemRow>(
    `select i.id, i.item_type, i.course_id, i.title, i.published_version, i.unpublished_at, v.version as latest_version,
       v.status as latest_status
     from content.items i
     left join lateral (select version, status from content.item_versions where item_id = i.id order by version desc limit 1) v on true
     where i.id = $1${lock ? ' for update of i' : ''}`,
    [itemId],
  );
  if (!rows[0]) throw problems.notFound();
  return rows[0];
}

interface VersionRow {
  item_id: string;
  version: number;
  locale: CmsVersion['locale'];
  status: string;
  body: { markdown?: string; widgets?: CmsVersion['widgets']; tutorMode?: CmsVersion['tutorMode']; changeNote?: string };
  author_id: string;
  created_at: Date;
}

const VERSION_COLUMNS = 'item_id, version, locale, status, body, author_id, created_at';

const toVersion = (r: VersionRow): CmsVersion => ({
  itemId: r.item_id,
  version: r.version,
  locale: r.locale,
  state: versionState(r.status),
  body: r.body.markdown ?? '',
  ...(r.body.widgets ? { widgets: r.body.widgets } : {}),
  ...(r.body.tutorMode ? { tutorMode: r.body.tutorMode } : {}),
  ...(r.body.changeNote ? { changeNote: r.body.changeNote } : {}),
  authorId: r.author_id,
  createdAt: iso(r.created_at),
});

export function createContentAdmin(db: ModuleDb): ContentAdminPort {
  const system = <T>(fn: (tx: Sql) => Promise<T>) => db.run({ kind: 'system' }, fn);

  return {
    async listCourses(admin, page) {
      assertEditor(admin);
      const { rows } = await system((tx) =>
        tx.query<CourseRow>(
          `select ${COURSE_COLUMNS} from content.courses c where c.archived_at is null and ($1::text is null or c.id < $1)
           order by c.id desc limit $2`,
          [typeof page.cursor?.['id'] === 'string' ? page.cursor['id'] : null, page.limit + 1],
        ),
      );
      return buildPage(rows.map(toCourse), page.limit, (c) => ({ id: c.courseId }));
    },

    async createCourse(admin, input) {
      assertEditor(admin);
      const id = ulid();
      return system(async (tx) => {
        await assertChapterLessons(tx, id, input.chapters);
        await tx.query(
          `insert into content.courses (id, slug, title, description, premium, chapters, created_by)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [id, id.toLowerCase(), input.title, input.description ?? null, input.premium ?? false, JSON.stringify(input.chapters ?? []), admin.adminId],
        );
        return toCourse(await findCourse(tx, id));
      });
    },

    async getCourse(admin, courseId) {
      assertEditor(admin);
      assertId(courseId);
      return toCourse(await system((tx) => findCourse(tx, courseId)));
    },

    async updateCourse(admin, courseId, input) {
      assertEditor(admin);
      assertId(courseId);
      return system(async (tx) => {
        await findCourse(tx, courseId);
        await assertChapterLessons(tx, courseId, input.chapters);
        await tx.query(
          'update content.courses set title = $2, description = $3, premium = $4, chapters = $5 where id = $1',
          [courseId, input.title, input.description ?? null, input.premium ?? false, JSON.stringify(input.chapters ?? [])],
        );
        return toCourse(await findCourse(tx, courseId));
      });
    },

    async createLesson(admin, courseId, input) {
      assertEditor(admin);
      assertId(courseId);
      return system(async (tx) => {
        const { rows } = await tx.query<{ chapters: CmsCourse['chapters'] }>(
          'select chapters from content.courses where id = $1 and archived_at is null for update',
          [courseId],
        );
        const chapters = rows[0]?.chapters;
        if (chapters === undefined) throw problems.notFound();
        const chapter = input.chapterIndex === undefined ? undefined : chapters[input.chapterIndex];
        if (input.chapterIndex !== undefined && chapter === undefined) {
          throw problems.validationFailed([{ path: 'chapterIndex', message: 'No chapter at this index' }]);
        }
        const id = ulid();
        await tx.query(
          `insert into content.items (id, course_id, item_type, position, premium, title, created_by)
           select $1, $2, 'lesson', coalesce(max(position) + 1, 0), $3, $4, $5
           from content.items where course_id = $2 and item_type = 'lesson'`,
          [id, courseId, input.premium ?? false, input.title, admin.adminId],
        );
        if (chapter) {
          chapter.lessonIds.push(id);
          await tx.query('update content.courses set chapters = $2 where id = $1', [courseId, JSON.stringify(chapters)]);
        }
        return toItem(await findItem(tx, id));
      });
    },

    async getItem(admin, itemId) {
      assertEditor(admin);
      assertId(itemId);
      return toItem(await system((tx) => findItem(tx, itemId)));
    },

    async listVersions(admin, itemId, page) {
      assertEditor(admin);
      assertId(itemId);
      const before = typeof page.cursor?.['version'] === 'number' ? page.cursor['version'] : null;
      const rows = await system(async (tx) => {
        await findItem(tx, itemId);
        const result = await tx.query<VersionRow>(
          `select ${VERSION_COLUMNS} from content.item_versions where item_id = $1 and ($2::int is null or version < $2)
           order by version desc limit $3`,
          [itemId, before, page.limit + 1],
        );
        return result.rows;
      });
      return buildPage(rows.map(toVersion), page.limit, (v) => ({ version: v.version }));
    },

    async createVersion(admin, itemId, input) {
      assertEditor(admin);
      assertId(itemId);
      return system(async (tx) => {
        const item = await findItem(tx, itemId, true);
        const version = (item.latest_version ?? 0) + 1;
        // The published catalogue reads the lesson title from the version body (content/domain/catalog.ts).
        const body = {
          markdown: input.body,
          ...(input.widgets ? { widgets: input.widgets } : {}),
          ...(input.tutorMode ? { tutorMode: input.tutorMode } : {}),
          changeNote: input.changeNote,
          ...(item.title ? { title: item.title[input.locale] } : {}),
        };
        const { rows } = await tx.query<VersionRow>(
          `insert into content.item_versions (item_id, version, locale, status, body, author_id)
           values ($1, $2, $3, 'draft', $4, $5) returning ${VERSION_COLUMNS}`,
          [itemId, version, input.locale, JSON.stringify(body), admin.adminId],
        );
        return toVersion(rows[0] as VersionRow);
      });
    },

    async getVersion(admin, itemId, version) {
      assertEditor(admin);
      assertId(itemId);
      if (!Number.isInteger(version) || version < 1) throw problems.notFound();
      const { rows } = await system((tx) =>
        tx.query<VersionRow>(`select ${VERSION_COLUMNS} from content.item_versions where item_id = $1 and version = $2`, [itemId, version]),
      );
      if (!rows[0]) throw problems.notFound();
      return toVersion(rows[0]);
    },
  };
}
