import { createHash } from 'node:crypto';
import { formulasOf } from '@qmath/render';
import MarkdownIt from 'markdown-it';
import { toLesson, toOutline, type Locale, type OutlineCourse } from '../domain/catalog.js';
import type { QuestionPackRow } from '../domain/question.js';

/** ADR-0016: one tutor context pack per lesson version and locale. */
export const MAX_PACK_TOKENS = 3_000;

export interface PublishItem {
  itemId: string;
  itemType: 'lesson' | 'exercise' | 'visualization' | 'examQuestion' | 'examTemplate';
  courseId: string;
  premium: boolean;
  topicIds: string[];
  version: number;
  /** The version's body per locale: one locale for a lesson, both for an exam question (ADR-0045). */
  bodies: Partial<Record<Locale, Record<string, unknown>>>;
  /** The item's bank question, for an exercise or exam question. */
  question?: QuestionPackRow;
  /** Its ID, which keys the grading pack: an exercise and an exam question of one question share it (ADR-0049). */
  questionId?: string;
}

export interface Artifacts {
  contentHash: string;
  /**
   * Served at `/content/v1/{key}`, immutable: from `content-published`, or for premium from the private `content-premium`
   * at `/content/v1/premium/{key}`, behind the entitlement cookie.
   */
  bundle?: { key: string; json: string; premium: boolean };
  /** Keys in the private bucket, never served. */
  contextPack?: { key: string; json: string };
  gradingPack?: { key: string; json: string };
}

/** A publish that can never succeed: the job fails at once instead of retrying. */
export class PublishRejected extends Error {
  override readonly name = 'PublishRejected';
  constructor(readonly code: string) {
    super(code);
  }
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

// shortcut: about 3 characters per token is conservative for Markdown with LaTeX; use the Bedrock token count if packs come near the cap.
const CHARS_PER_TOKEN = 3;
export const estimateTokens = (text: string) => Math.ceil(text.length / CHARS_PER_TOKEN);

export function lessonBundlePath(locale: Locale, courseId: string, hash: string, lessonId: string): string {
  return `${locale}/courses/${courseId}/${hash}/${lessonId}.json`;
}

/** The URL path a bundle is served at. Premium bundles are never reachable by a Storage URL. */
export const bundleUrlPath = (premium: boolean, key: string) => `/content/v1/${premium ? 'premium/' : ''}${key}`;

function buildLesson(item: PublishItem) {
  const [entry, ...more] = Object.entries(item.bodies) as [Locale, Record<string, unknown>][];
  if (!entry || more.length > 0) throw new PublishRejected('ONE_LOCALE_PER_LESSON_VERSION');
  const [locale, body] = entry;
  const lesson = toLesson({ lesson_id: item.itemId, course_id: item.courseId, premium: item.premium, topic_ids: item.topicIds, version: item.version, body });
  return { locale, json: JSON.stringify(lesson), pack: JSON.stringify({ ...lesson, locale, topicIds: item.topicIds }) };
}

/** How many characters a lesson version is over the context pack cap; 0 when it can be published. The CMS refuses such a save. */
export const lessonOverflow = (item: PublishItem) => Math.max(0, buildLesson(item).pack.length - MAX_PACK_TOKENS * CHARS_PER_TOKEN);

/**
 * Builds what one published version puts in Storage. Lessons get a bundle (premium ones in the private bucket) and a
 * tutor context pack; exercises and exam questions get a grading pack, which may hold answers and so is never public.
 */
export function buildArtifacts(item: PublishItem): Artifacts {
  if (item.itemType === 'lesson') {
    const { locale, json, pack } = buildLesson(item);
    const contentHash = sha256(json);
    if (estimateTokens(pack) > MAX_PACK_TOKENS) throw new PublishRejected('CONTEXT_PACK_TOO_LARGE');
    return {
      contentHash,
      bundle: { key: lessonBundlePath(locale, item.courseId, contentHash, item.itemId), json, premium: item.premium },
      contextPack: { key: `context-packs/${item.itemId}/${item.version}.json`, json: pack },
    };
  }
  // Hints are for exercises only, and exams also reads this pack for timed exams.
  const bodies = Object.fromEntries(Object.entries(item.bodies).map(([l, { changeNote: _changeNote, hints: _hints, ...body }]) => [l, body]));
  const q = item.question;
  // One pack per question version, read by exams at `grading-packs/{questionId}/{version}.json`, so it holds every published locale. The
  // grader compares the answer with the key and the step-by-step solution (ADR-0047).
  const question = q && {
    type: q.type,
    stem: q.stem,
    answerKey: q.answer_key,
    solution: q.solution,
    ...(q.tolerance === null ? {} : { tolerance: Number(q.tolerance) }),
    ...(q.units === null ? {} : { units: q.units }),
    ...(q.symbolic_form === null ? {} : { symbolicForm: q.symbolic_form }),
    ...(q.rubric === null ? {} : { rubric: q.rubric }),
    ...(q.options === null ? {} : { options: q.options }),
  };
  const json = JSON.stringify({
    itemId: item.itemId,
    itemType: item.itemType,
    version: item.version,
    topicIds: item.topicIds,
    bodies,
    ...(question ? { question } : {}),
  });
  const graded = item.itemType === 'exercise' || item.itemType === 'examQuestion';
  return { contentHash: sha256(json), ...(graded ? { gradingPack: { key: `grading-packs/${item.questionId ?? item.itemId}/${item.version}.json`, json } } : {}) };
}

export interface OutlineLesson {
  lesson_id: string;
  premium: boolean;
  body: unknown;
  content_hash: string;
}

const lessonFormulas = ({ body }: OutlineLesson) => {
  const markdown = (body as { markdown?: unknown } | null)?.markdown;
  return typeof markdown === 'string' ? formulasOf(markdown) : '';
};

/**
 * The static outline also tells the client where each lesson bundle is, as `bundlePath` under `/content/v1/`, and with
 * `formulas` that the course has a formula sheet.
 */
export function buildOutline(locale: Locale, course: OutlineCourse, rows: readonly OutlineLesson[]) {
  const outline = toOutline(locale, course, rows);
  const paths = new Map(rows.map((r) => [r.lesson_id, bundleUrlPath(r.premium, lessonBundlePath(locale, course.id, r.content_hash, r.lesson_id))]));
  return {
    ...outline,
    ...(rows.some((r) => lessonFormulas(r) !== '') ? { formulas: true } : {}),
    chapters: outline.chapters.map((c) => ({ ...c, lessons: c.lessons.map((l) => ({ ...l, bundlePath: paths.get(l.lessonId) })) })),
  };
}

/**
 * The public formula sheet of a course: the marked formulas of its free lessons, in the outline's order. Of premium
 * lessons it says only that they have some.
 */
export function buildFormulas(locale: Locale, course: OutlineCourse, rows: readonly OutlineLesson[]) {
  const { courseId, title, chapters } = toOutline(locale, course, rows);
  const formulas = new Map(rows.map((r) => [r.lesson_id, lessonFormulas(r)]));
  const lessons = chapters.flatMap((c) => c.lessons).map((l) => ({ ...l, markdown: formulas.get(l.lessonId) ?? '' })).filter((l) => l.markdown !== '');
  return {
    locale,
    courseId,
    title,
    lessons: lessons.filter((l) => !l.premium).map((l) => ({ lessonId: l.lessonId, title: l.title, markdown: l.markdown })),
    premiumFormulas: lessons.some((l) => l.premium),
  };
}

export interface SearchRow {
  lesson_id: string;
  course_id: string;
  premium: boolean;
  title: string;
  /** The lesson text, of premium lessons too: only its headings may leave `buildSearch`. */
  markdown: string;
  topics: string[];
}

const md = new MarkdownIt();

/**
 * The `#` headings, as Markdown. An underlined heading does not count: a paragraph right above a `---` line is one, and
 * that would put lesson text in the public file.
 */
function headingsOf(markdown: string): string[] {
  const tokens = md.parse(markdown, {});
  return tokens.flatMap((t, i) => (t.type === 'heading_open' && t.markup.startsWith('#') ? [tokens[i + 1]?.content ?? ''] : [])).filter((h) => h !== '');
}

/** The public search file of a locale: what the course page can find a lesson by, and never any other lesson text. */
export function buildSearch(locale: Locale, rows: readonly SearchRow[]) {
  return {
    locale,
    lessons: rows.map((r) => ({
      lessonId: r.lesson_id,
      courseId: r.course_id,
      title: r.title,
      premium: r.premium,
      topics: r.topics,
      headings: headingsOf(r.markdown),
    })),
  };
}
