import type { ModuleDb } from '../../db.js';
export { gridOf } from '../domain/answer-rule.js';
export type { AnswerRule, TypicalError } from '../domain/answer-rule.js';
export { drawValues, fillQuestion } from '../domain/variables.js';
export type { Variable, VariableQuestion } from '../domain/variables.js';
import type { ExamContentSource, PublishedQuestion, PublishedTemplate } from '../../exams/index.js';

interface QuestionRow {
  item_type: PublishedQuestion['itemType'];
  question_id: string;
  lesson_id: string | null;
  course_id: string | null;
  topic_ids: string[];
  premium: boolean;
  type: PublishedQuestion['type'] | null;
  stem: PublishedQuestion['stem'] | null;
  answer_key: unknown;
  tolerance: string | null;
  units: string | null;
  symbolic_form: string | null;
  rubric: NonNullable<PublishedQuestion['rubric']> | null;
  solution: PublishedQuestion['stem'] | null;
  options: string[] | null;
  variables: NonNullable<PublishedQuestion['variables']> | null;
  answer_rule: PublishedQuestion['answerRule'] | null;
  typical_errors: PublishedQuestion['typicalErrors'] | null;
}

interface TemplateRow {
  course_id: string | null;
  premium: boolean;
  title: PublishedTemplate['title'] | null;
  duration_sec: number;
  question_count: number;
  selection: unknown;
  pass_ratio: string;
}

/** ADR-0047 adds the step-by-step solution to the projection; exams shows it on the review and every exercise attempt. */
export type ExamQuestionContent = PublishedQuestion & { solution?: PublishedQuestion['stem'] };

export interface ContentExamSource extends ExamContentSource {
  question(itemId: string, version: number): Promise<ExamQuestionContent | undefined>;
}

/**
 * Content's reader for the exams projection (README §4.4), on content's own role. An `examTemplate` item is live at the
 * `content.exam_templates` version with the same number (ADR-0045). An `exercise` or `examQuestion` item is
 * live in either locale at the bank version of its question with the same number (per-locale columns: versions are
 * numbered across locales); the answer data comes from `content.questions` and an exercise's lesson from that version
 * (ADR-0049). Returns undefined unless that exact version is the one published now. A database failure throws, so the
 * exams consumer retries. Answer data is never logged; only the item ID is.
 */
export function createExamContentSource(
  db: ModuleDb,
  log: (entry: Record<string, string | number>) => void = () => undefined,
): ContentExamSource {
  return {
    async question(itemId, version) {
      const row = await db.run({ kind: 'system' }, async (tx) => {
        const { rows } = await tx.query<QuestionRow>(
          `select i.item_type, coalesce(i.question_id, i.id) as question_id, i.course_id, i.topic_ids, i.premium,
                  (select v.body ->> 'lessonId' from content.item_versions v where v.item_id = i.id and v.version = $2 limit 1) as lesson_id,
                  q.type, q.stem, q.answer_key, q.tolerance::text as tolerance, q.units, q.symbolic_form, q.rubric, q.solution, q.options, q.variables,
                  q.answer_rule, q.typical_errors
             from content.items i
             left join content.questions q on q.question_id = coalesce(i.question_id, i.id) and q.version = $2
            where i.id = $1 and i.item_type in ('exercise', 'examQuestion') and $2 in (i.published_version_en, i.published_version_sv)
              and i.unpublished_at is null`,
          [itemId, version],
        );
        return rows[0];
      });
      if (row === undefined) return undefined;
      if (row.type === null || row.stem === null || row.course_id === null) {
        log({ level: 'warn', msg: 'published exam question has no bank version or course', itemId, version });
        return undefined;
      }
      return {
        itemId,
        itemType: row.item_type,
        questionId: row.question_id,
        ...(row.lesson_id === null ? {} : { lessonId: row.lesson_id }),
        version,
        courseId: row.course_id,
        type: row.type,
        stem: row.stem,
        answerKey: row.answer_key,
        ...(row.tolerance === null ? {} : { tolerance: Number(row.tolerance) }),
        ...(row.units === null ? {} : { units: row.units }),
        ...(row.symbolic_form === null ? {} : { symbolicForm: row.symbolic_form }),
        ...(row.rubric === null ? {} : { rubric: row.rubric }),
        ...(row.solution === null ? {} : { solution: row.solution }),
        ...(row.options === null ? {} : { options: row.options }),
        ...(row.variables ? { variables: row.variables } : {}),
        ...(row.answer_rule ? { answerRule: row.answer_rule } : {}),
        ...(row.typical_errors ? { typicalErrors: row.typical_errors } : {}),
        topicIds: row.topic_ids,
        premium: row.premium,
      };
    },

    async template(templateId, version) {
      const row = await db.run({ kind: 'system' }, async (tx) => {
        const { rows } = await tx.query<TemplateRow>(
          `select i.course_id, i.premium, t.title, t.duration_sec, t.question_count, t.selection, t.pass_ratio
             from content.items i
             left join content.exam_templates t on t.template_id = i.id and t.version = $2
            where i.id = $1 and i.item_type = 'examTemplate' and $2 in (i.published_version_en, i.published_version_sv)
              and i.unpublished_at is null`,
          [templateId, version],
        );
        return rows[0];
      });
      if (row === undefined) return undefined;
      if (row.title === null || row.course_id === null) {
        log({ level: 'warn', msg: 'published exam template has no template version or course', itemId: templateId, version });
        return undefined;
      }
      return {
        templateId,
        version,
        courseId: row.course_id,
        title: row.title,
        durationSec: row.duration_sec,
        questionCount: row.question_count,
        selection: row.selection,
        passRatio: Number(row.pass_ratio),
        premium: row.premium,
      };
    },
  };
}
