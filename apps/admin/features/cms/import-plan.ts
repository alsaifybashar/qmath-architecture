import type { ImportState } from './actions';
import { lacksRule, ruleErrors } from './answer-rules';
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
  /** With the earlier topics each one builds on. */
  topics: (Names & { buildsOn?: Names[] })[];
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
  /** What to look at in a file that can be imported. */
  warnings?: Problem[];
  newChapter?: Names;
  newTopics: Names[];
}

export const bothNames = (n: Names) => `${n.sv} / ${n.en}`;
const keyOf = (n: Names) => `${n.sv.trim()} / ${n.en.trim()}`;
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
const linesOf = (text: string) => text.split(/\r\n|\r|\n/);
const isSame = (a: Names, b: Names) => a.sv.trim() === b.sv.trim() && a.en.trim() === b.en.trim();
/** Also when the languages are swapped. */
const sharesName = (a: Names, b: Names) => [a.sv, a.en].some((x) => [b.sv, b.en].some((y) => x.trim() === y.trim()));

/** A copy of the check of content (`topicCycle` in content/admin): the shortest cycle from `start` back to itself, if there is one. */
export function topicCycle(links: ReadonlyMap<string, readonly string[]>, start: string): string[] | undefined {
  const from = new Map<string, string>();
  const queue = [start];
  for (const id of queue) {
    for (const next of links.get(id) ?? []) {
      if (next === start) {
        const path = [id, start];
        for (let at = id; at !== start; ) path.unshift((at = from.get(at) as string));
        return path;
      }
      if (from.has(next)) continue;
      from.set(next, id);
      queue.push(next);
    }
  }
  return undefined;
}

/** The line where a `Chapter`, `Topic`, `Topics`, `Builds on` or `Title` field holds the name. */
function nameLine(text: string, field: RegExp, name: Names): { line?: number } {
  const lines = linesOf(text).map((l) => (field.test(l.trim()) ? plain(l.slice(l.indexOf(':') + 1)) : ''));
  // Another line can hold a name that starts the same, such as the right spelling.
  const exact = lines.findIndex((l) => l.split(';').some((part) => part.trim() === bothNames(name)));
  const at = exact === -1 ? lines.findIndex((l) => l.includes(name.sv) || l.includes(name.en)) : exact;
  return at === -1 ? {} : { line: at + 1 };
}

/**
 * What each file, in order, would create in the course, and why it cannot. Names that an earlier file of the same choice
 * creates count as known. The route checks all of it again, and the questions, which this page does not know.
 */
export function planImport(files: readonly ChosenFile[], course: CourseNames, m: CmsMessages): PlannedFile[] {
  const [chapters, topics, lessons] = [[...course.chapters], [...course.topics], [...course.lessons]];
  let links = new Map(course.topics.map((t) => [keyOf(t), (t.buildsOn ?? []).map(keyOf)]));
  return files.map(({ name, text, tooBig }) => {
    if (tooBig) return { name, problems: [{ text: m.imports.tooBig }], newTopics: [] };
    const garbled = linesOf(text).findIndex((l) => l.includes('\uFFFD'));
    if (garbled !== -1) return { name, problems: [{ line: garbled + 1, text: m.imports.encoding }], newTopics: [] };
    const parsed = parseImportFile(text);
    if (!parsed.ok) return { name, problems: parsed.errors.map((e) => ({ line: e.line, text: importErrorText(m.imports.lang, e) })), newTopics: [] };
    const { file } = parsed;
    const problems: Problem[] = [];
    /** The names not in `known`; one that is only partly the same is a problem. */
    const added = (known: readonly Names[], wanted: readonly Names[], field: RegExp): Names[] => {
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
    if (title && lessons.some((l) => sharesName(l, title))) problems.push({ ...nameLine(text, /^title/i, title), text: `${m.imports.existing} ${bothNames(title)}` });
    const [newChapter] = added(chapters, file.lesson?.chapter ? [file.lesson.chapter] : [], /^chapter/i);
    const listed = file.topics ?? [];
    const used = [...(file.exercises ?? []), ...(file.examQuestions ?? []), ...(file.examTemplate ? [file.examTemplate] : [])].flatMap((x) => x.topics ?? []);
    const newTopics = added(topics, [...listed.flatMap((t) => [t.title, ...(t.buildsOn ?? [])]), ...used], /^(topics?|builds on)\s*:/i);
    const linked = new Map([...links, ...listed.flatMap((t) => (t.buildsOn === undefined ? [] : [[keyOf(t.title), t.buildsOn.map(keyOf)] as const]))]);
    for (const [i, { title: topic, buildsOn }] of listed.entries()) {
      const cycle = buildsOn && topicCycle(linked, keyOf(topic));
      if (cycle) problems.push({ ...placeOf(text, `topics.${i}.buildsOn`), text: `${m.imports.cycle} ${cycle.join(` ${m.imports.cycleStep} `)}.` });
    }
    const questions = (['exercises', 'examQuestions'] as const).flatMap((kind) => (file[kind] ?? []).map((q, i) => ({ q, path: `${kind}.${i}` })));
    for (const { q, path } of questions) for (const e of ruleErrors(m.imports.lang, q)) problems.push({ ...placeOf(text, `${path}.${e.path}`), text: e.text });
    const warnings = questions.flatMap(({ q, path }) => (lacksRule(q) ? [{ ...placeOf(text, `${path}.answerKey`), text: m.imports.lacksRule }] : []));
    if (problems.length === 0) {
      if (newChapter) chapters.push(newChapter);
      if (title) lessons.push(title);
      topics.push(...newTopics);
      links = linked;
    }
    return { name, file, problems, newTopics, ...(warnings.length > 0 ? { warnings } : {}), ...(newChapter ? { newChapter } : {}) };
  });
}

const FIELD: Record<string, string> = {
  title: 'Title', chapter: 'Chapter', stem: 'Question', solution: 'Solution', answerKey: 'Answer key', options: 'Options', topics: 'Topics', tolerance: 'Tolerance', units: 'Units', variables: 'Random numbers', difficulty: 'Difficulty', answerRule: 'Answer rule', typicalErrors: 'Typical error',
  buildsOn: 'Builds on', durationSec: 'Minutes', questionCount: 'Questions', passRatio: 'Pass mark',
};

/** Fields with a number of their own, such as `Hint 2`. */
const NUMBERED: Record<string, string> = { hints: 'Hint', typicalErrors: 'Typical error' };

/** Where in the file a path of the import route is, such as `exercises.1.solution.en`. */
function placeOf(text: string, path: string): Pick<Problem, 'line' | 'where'> {
  const parts = path.split(/[.[\]]+/);
  const numbered = { topics: 'Topic', exercises: 'Exercise', examQuestions: 'Exam question' }[parts[0] ?? ''];
  if (numbered !== undefined && parts[1] === undefined) return { where: path };
  const nth = numbered === undefined ? 0 : Number(parts[1]);
  // The fields of a topic hold both languages on one line.
  const isTopic = parts[0] === 'topics';
  const lang = isTopic ? undefined : parts.find((p) => p === 'sv' || p === 'en');
  const written = parts[1] === 'versions' ? `${parts[3] === 'widgets' ? 'Widgets' : 'Body'} (${lang ?? ''})` : undefined;
  const heading = numbered ?? written ?? { lesson: 'Lesson', examTemplate: 'Exam' }[parts[0] ?? ''];
  if (heading === undefined) return path === '' ? {} : { where: path };
  const isNumbered = Object.hasOwn(NUMBERED, parts[2] ?? '');
  const field = isTopic && parts[2] === 'title' ? 'Topic' : written === undefined ? isNumbered && parts[3] !== undefined ? `${NUMBERED[parts[2] ?? '']} ${Number(parts[3]) + 1}` : FIELD[parts[numbered === undefined ? 1 : 2] ?? ''] : undefined;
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
