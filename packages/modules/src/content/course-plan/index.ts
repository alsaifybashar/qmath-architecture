import type { ModuleDb } from '../../db.js';
import { toOutline, type Locale, type OutlineCourse } from '../domain/catalog.js';

interface LiveRow {
  id: string;
  item_type: 'lesson' | 'exercise';
  locale: Locale;
  /** The lesson of an exercise. */
  lesson_id: string | null;
  /** The chapter that a lesson of the dev seed names in its body. */
  chapter: unknown;
}

export interface CoursePlan {
  /**
   * The live exercises of a course in the order of its outline: by the place of their lesson, then by position and ID. An
   * exercise that is live in either language counts, if its lesson is live in that language too. Empty for a course that is
   * unknown or archived.
   */
  exerciseOrder(courseId: string): Promise<string[]>;
  /** The topics that build on earlier topics of their course, with the IDs of those, for all courses. */
  topicLinks(): Promise<Map<string, readonly string[]>>;
}

/**
 * Content's reader for how a course is built, on content's own role, for modules that may not read its tables (README §4.3).
 * It reads the tables and not the static outline, so a moved lesson counts at once. A database failure throws.
 */
export function createCoursePlan(db: ModuleDb): CoursePlan {
  return {
    async exerciseOrder(courseId) {
      const { chapters, rows } = await db.run({ kind: 'system' }, async (tx) => ({
        chapters: (await tx.query<Pick<OutlineCourse, 'chapters'>>('select chapters from content.courses where id = $1 and archived_at is null', [courseId])).rows[0]?.chapters,
        // An item can be live at another version in each language; the newest comes first.
        rows: (
          await tx.query<LiveRow>(
            `select i.id, i.item_type, v.locale, v.body ->> 'lessonId' as lesson_id, v.body -> 'chapter' as chapter
               from content.items i
               join content.item_versions v on v.item_id = i.id and v.status = 'published'
                and v.version = case v.locale when 'sv' then i.published_version_sv else i.published_version_en end
              where i.course_id = $1 and i.item_type in ('lesson', 'exercise') and i.unpublished_at is null
              order by i.position, i.id, v.version desc, v.locale`,
            [courseId],
          )
        ).rows,
      }));
      if (chapters === undefined) return [];
      const lessons = new Map<string, { lesson_id: string; premium: boolean; body: unknown; exercises: string[] }>();
      const live = new Set<string>();
      for (const { id, locale, chapter } of rows.filter((r) => r.item_type === 'lesson')) {
        live.add(`${id} ${locale}`);
        if (!lessons.has(id)) lessons.set(id, { lesson_id: id, premium: false, body: { chapter }, exercises: [] });
      }
      const placed = new Set<string>();
      for (const { id, locale, lesson_id } of rows.filter((r) => r.item_type === 'exercise')) {
        if (lesson_id === null || placed.has(id) || !live.has(`${lesson_id} ${locale}`)) continue;
        placed.add(id);
        lessons.get(lesson_id)?.exercises.push(id);
      }
      const outline = toOutline('en', { id: courseId, slug: '', title: null, chapters }, [...lessons.values()]);
      return outline.chapters.flatMap((c) => c.lessons).flatMap((l) => lessons.get(l.lessonId)?.exercises ?? []);
    },

    async topicLinks() {
      const { rows } = await db.run({ kind: 'system' }, (tx) => tx.query<{ id: string; builds_on: string[] }>("select id, builds_on from content.topics where builds_on <> '{}'"));
      return new Map(rows.map((r) => [r.id, r.builds_on]));
    },
  };
}
