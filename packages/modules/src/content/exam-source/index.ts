import type { ModuleDb } from '../../db.js';
import type { ExamContentSource, PublishedQuestion } from '../../exams/templates/index.js';

interface QuestionRow {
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
}

/** ADR-0047 adds the step-by-step solution to the projection; exams shows it on the review and every exercise attempt. */
export type ExamQuestionContent = PublishedQuestion & { solution?: PublishedQuestion['stem'] };

export interface ContentExamSource extends ExamContentSource {
  question(questionId: string, version: number): Promise<ExamQuestionContent | undefined>;
}

/**
 * Content's reader for the exams projection (README §4.4), on content's own role. An exam question is the CMS item
 * `examQuestion` whose id is the question-bank `question_id`, live in either locale at the bank version of the same number (per-locale columns: versions are numbered across locales); the
 * answer data comes from `content.questions`. Returns undefined unless that exact version is the one published now. A
 * database failure throws, so the exams consumer retries. Answer data is never logged; only the item ID is.
 */
export function createExamContentSource(
  db: ModuleDb,
  log: (entry: Record<string, string | number>) => void = () => undefined,
): ContentExamSource {
  return {
    async question(questionId, version) {
      const row = await db.run({ kind: 'system' }, async (tx) => {
        const { rows } = await tx.query<QuestionRow>(
          `select i.course_id, i.topic_ids, i.premium, q.type, q.stem, q.answer_key, q.tolerance::text as tolerance, q.units,
                  q.symbolic_form, q.rubric, q.solution
             from content.items i
             left join content.questions q on q.question_id = i.id and q.version = $2
            where i.id = $1 and i.item_type = 'examQuestion' and $2 in (i.published_version_en, i.published_version_sv)
              and i.unpublished_at is null`,
          [questionId, version],
        );
        return rows[0];
      });
      if (row === undefined) return undefined;
      if (row.type === null || row.stem === null || row.course_id === null) {
        log({ level: 'warn', msg: 'published exam question has no bank version or course', itemId: questionId, version });
        return undefined;
      }
      return {
        questionId,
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
        topicIds: row.topic_ids,
        premium: row.premium,
      };
    },

    // shortcut: no contract lets an editor author a template's duration, question count or selection, so no template is ever readable and exams skips them; implement once that contract decision is made (see CNT-02b PR).
    async template() {
      return undefined;
    },
  };
}
