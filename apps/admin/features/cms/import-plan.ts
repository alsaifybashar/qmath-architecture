import type { ImportState } from './actions';
import { placeholderText } from './error-text';
import { importErrorText, parseImportFile, type ImportFile, type Names } from './import-file';
import type { CmsMessages } from './messages';

export interface ChosenFile {
  name: string;
  text: string;
  /** Not read, so `text` is empty. */
  tooBig?: boolean;
}
export interface CourseNames {
  chapters: Names[];
  topics: Names[];
  lessons: Names[];
}
export interface Problem {
  line?: number;
  /** The section and field, in the file's own words. */
  where?: string;
  text: string;
  /** The route's own reason, which is in English only. */
  reason?: string;
}
export interface PlannedFile {
  name: string;
  file?: ImportFile;
  problems: Problem[];
  newChapter?: Names;
  newTopics: Names[];
}

export const bothNames = (n: Names) => `${n.sv} / ${n.en}`;
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
const linesOf = (text: string) => text.split(/\r\n|\r|\n/);
const isSame = (a: Names, b: Names) => a.sv.trim() === b.sv.trim() && a.en.trim() === b.en.trim();
/** Also when the languages are swapped. */
const sharesName = (a: Names, b: Names) => [a.sv, a.en].some((x) => [b.sv, b.en].some((y) => x.trim() === y.trim()));

/** The line where a `Chapter`, `Topics` or `Title` field holds the name. */
function nameLine(text: string, field: string, name: Names): { line?: number } {
  const at = linesOf(text).findIndex((l) => l.trim().toLowerCase().startsWith(field) && (plain(l).includes(name.sv) || plain(l).includes(name.en)));
  return at === -1 ? {} : { line: at + 1 };
}

/**
 * What each file, in order, would create in the course, and why it cannot. Names that an earlier file of the same choice
 * creates count as known. The route checks all of it again, and the questions, which this page does not know.
 */
export function planImport(files: readonly ChosenFile[], course: CourseNames, m: CmsMessages): PlannedFile[] {
  const [chapters, topics, lessons] = [[...course.chapters], [...course.topics], [...course.lessons]];
  return files.map(({ name, text, tooBig }) => {
    if (tooBig) return { name, problems: [{ text: m.imports.tooBig }], newTopics: [] };
    const garbled = linesOf(text).findIndex((l) => l.includes('\uFFFD'));
    if (garbled !== -1) return { name, problems: [{ line: garbled + 1, text: m.imports.encoding }], newTopics: [] };
    const parsed = parseImportFile(text);
    if (!parsed.ok) return { name, problems: parsed.errors.map((e) => ({ line: e.line, text: importErrorText(m.imports.lang, e) })), newTopics: [] };
    const { file } = parsed;
    const problems: Problem[] = [];
    /** The names not in `known`; one that is only partly the same is a problem. */
    const added = (known: readonly Names[], wanted: readonly Names[], field: string): Names[] => {
      const fresh: Names[] = [];
      for (const want of wanted) {
        const seen = [...known, ...fresh];
        if (seen.some((k) => isSame(k, want))) continue;
        const half = seen.find((k) => sharesName(k, want));
        if (half) problems.push({ ...nameLine(text, field, want), text: `${bothNames(want)}: ${m.imports.halfMatch} ${bothNames(half)}.` });
        else fresh.push(want);
      }
      return fresh;
    };
    const title = file.lesson?.title;
    if (title && lessons.some((l) => sharesName(l, title))) problems.push({ ...nameLine(text, 'title', title), text: `${m.imports.existing} ${bothNames(title)}` });
    const [newChapter] = added(chapters, file.lesson?.chapter ? [file.lesson.chapter] : [], 'chapter');
    const newTopics = added(topics, [...(file.exercises ?? []), ...(file.examQuestions ?? []), ...(file.examTemplate ? [file.examTemplate] : [])].flatMap((x) => x.topics ?? []), 'topics');
    if (problems.length === 0) {
      if (newChapter) chapters.push(newChapter);
      if (title) lessons.push(title);
      topics.push(...newTopics);
    }
    return { name, file, problems, newTopics, ...(newChapter ? { newChapter } : {}) };
  });
}

const FIELD: Record<string, string> = {
  title: 'Title', chapter: 'Chapter', stem: 'Question', solution: 'Solution', answerKey: 'Answer key', options: 'Options', topics: 'Topics', tolerance: 'Tolerance', units: 'Units', variables: 'Random numbers',
  durationSec: 'Minutes', questionCount: 'Questions', passRatio: 'Pass mark',
};

/** Where in the file a path of the import route is, such as `exercises.1.solution.en`. */
function placeOf(text: string, path: string): Pick<Problem, 'line' | 'where'> {
  const parts = path.split(/[.[\]]+/);
  const numbered = { exercises: 'Exercise', examQuestions: 'Exam question' }[parts[0] ?? ''];
  const nth = numbered === undefined ? 0 : Number(parts[1]);
  const lang = parts.find((p) => p === 'sv' || p === 'en');
  const written = parts[1] === 'versions' ? `${parts[3] === 'widgets' ? 'Widgets' : 'Body'} (${lang ?? ''})` : undefined;
  const heading = numbered ?? written ?? { lesson: 'Lesson', examTemplate: 'Exam' }[parts[0] ?? ''];
  if (heading === undefined) return path === '' ? {} : { where: path };
  const field = written === undefined ? FIELD[parts[numbered === undefined ? 1 : 2] ?? ''] : undefined;
  const lines = linesOf(text).map((l) => plain(l).toLowerCase());
  const start = lines.flatMap((l, i) => (l.replace(/[=\s]/g, '') === heading.toLowerCase().replace(/\s/g, '') && l.startsWith('===') ? [i] : []))[nth];
  const label = field === undefined ? undefined : `${field}${lang === undefined ? '' : ` (${lang})`}`;
  const inside = start === undefined || label === undefined ? -1 : lines.slice(start + 1).findIndex((l) => l.startsWith(label.toLowerCase()));
  // The path counts the random numbers, which are the lines of their field that are not blank.
  const random = parts[2] === 'variables' && start !== undefined && inside !== -1 ? lines.slice(start + 1 + inside).map((l) => l.replace(/^random numbers ?:/, '').trim()) : [];
  const below = random.flatMap((l, i) => (l === '' ? [] : [i]))[Number(parts[3])] ?? 0;
  return {
    where: `${heading}${numbered === undefined ? '' : ` ${nth + 1}`}${label === undefined ? '' : `, ${label}`}`,
    ...(start === undefined ? {} : { line: start + 1 + (inside + 1) + below }),
  };
}

/** Why the route refused a file, at the lines it is about. */
export function refusalProblems(text: string, state: ImportState, m: CmsMessages): Problem[] {
  if (state.existing) return state.existing.map((e) => ({ ...placeOf(text, e.path), text: `${m.imports.existing} ${e.name}` }));
  if (state.tooLongBy !== undefined) return (state.errors ?? []).map((e) => ({ ...placeOf(text, e.path), text: `${m.lessonTooLong} ${state.tooLongBy}` }));
  if (state.errors) {
    return state.errors.map((e) => ({
      ...placeOf(text, e.path),
      ...(e.placeholder !== undefined ? { text: placeholderText(m, e.placeholder) } : { text: m.imports.refused, ...(e.message === undefined ? {} : { reason: e.message }) }),
    }));
  }
  return [{ text: state.error === 'CONFLICT' ? m.imports.existing : state.error === 'INTERNAL' ? m.imports.noAnswer : Object.hasOwn(m.errors, state.error ?? '') ? (m.errors[state.error ?? ''] as string) : m.failed }];
}
