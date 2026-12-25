import type { ExamQuestionInput } from '@qmath/modules/content/admin';
import { parseWidget, renderInline, renderMarkdown } from '@qmath/render';
import { TEMPLATE_MAX_MINUTES } from './template';
import { parseWidgets } from './widgets';

/** Course files as authors write them (docs/operations/authoring-guide.md, docs/operations/sample-course/). */

type Lang = 'en' | 'sv';
export type Names = Record<Lang, string>;
export interface ImportVersion {
  body: string;
  widgets?: Record<string, unknown>[];
}
/** `questionSchema` of content's CMS routes, with topic names for `topicIds`. */
export type ImportQuestion = Pick<ExamQuestionInput, 'type' | 'stem' | 'answerKey' | 'tolerance' | 'units' | 'options'> & { solution: Names; topics: Names[] };
/** `CmsExamTemplateInput`, with topic names for `selection`. */
export interface ImportExamTemplate {
  title: Names;
  durationSec: number;
  questionCount: number;
  passRatio: number;
  topics?: Names[];
}
/** The body of the import route: names, not IDs. */
export interface ImportFile {
  lesson?: { title: Names; chapter?: Names; versions: Record<Lang, ImportVersion> };
  exercises?: ImportQuestion[];
  examQuestions?: ImportQuestion[];
  examTemplate?: ImportExamTemplate;
}

const en = {
  emptyFile: 'The file is empty. Copy a file from the sample course and fill it in.',
  textOutsideSection: 'This text is before the first section. Start the file with a line such as "=== Lesson ===".',
  unknownSection: 'There is no section "{name}". Use one of: {known}.',
  duplicateSection: 'The section "{name}" is already in this file. Remove one, or move it to a file of its own.',
  missingSection: 'The lesson has no "=== {name} ===" section with text. Add it.',
  needsLesson: '"{name}" belongs to a lesson. Add a "=== Lesson ===" section to the file.',
  unknownField: 'There is no field "{name}" here. Check the spelling, or reword the line if it is part of a text.',
  duplicateField: '"{name}:" is already in this section. Remove one, or reword the line if it is part of a text.',
  needsLanguage: 'Write "{name} (sv):" or "{name} (en):". If the line is part of a text, reword it.',
  missingField: 'Add "{name}:" with a value.',
  unexpectedText: 'This line does not belong to any field. "{name}" takes one line only.',
  textOutsideField: 'This text is not in a field. Start the line with a field name, such as "{name}:".',
  tooLong: '"{name}" is longer than {max} characters. Shorten it.',
  type: 'The type "{value}" does not exist. Use mc, tf, numeric or symbolic.',
  aiGraded: 'aiGraded questions cannot be imported: the AI tutor is off. Rewrite the question as mc, tf, numeric or symbolic.',
  notForType: '"{name}" does not apply to a question of type {type}. Leave it empty.',
  topicName: 'Write the topic "{value}" as "Swedish name / English name", with ";" between topics. A name cannot contain " / " or ";".',
  topicCount: 'Give at most {max} topics.',
  optionCount: 'Give 2 to 10 options, one per line. There are {count}.',
  optionTwice: 'The option "{value}" is there twice. Change or remove one.',
  optionTooLong: 'The option is longer than 64 characters. Shorten it, or move the text to the question and use A, B, C as options.',
  mcKey: 'The answer key "{value}" is not one of the options. Copy the right option exactly.',
  tfKey: 'The answer key of a true/false question is true or false, not "{value}".',
  decimalComma: 'Write "{value}" with a decimal point, not a comma.',
  number: '"{name}" must be a number such as 2.5 or -3, not "{value}".',
  notNegative: '"{name}" cannot be negative.',
  range: '"{name}" must be a whole number from {min} to {max}, not "{value}".',
  passMark: 'The pass mark must be a percentage above 0 and at most 100, without the % sign, not "{value}".',
  symbolicKey: 'The grader cannot read "{part}" in this answer key. Use one-letter variables with * between them, ^ for powers, ( ) in pairs, a decimal point and these functions: {functions}.',
  maths: 'The formula "{source}" is not valid. Correct the LaTeX.',
  curlyQuotes: 'The widget list has curly quotes. Replace them with straight quotes ("), and write the file in a plain-text editor.',
  backslash: 'In a widget list, write every backslash twice: "\\\\frac", not "\\frac".',
  widgetsJson: 'The widget list is not valid JSON. Check the commas, quotes and brackets on this line and the line before.',
  widgetsList: 'The widgets must be a JSON list, [ ... ], of at most 50 widgets in { }.',
  widget: 'Widget {index} is not valid: {detail}.',
  widgetMissing: 'There is no widget {index} in "{name}". The first widget is number 0.',
};
export type ImportErrorKey = keyof typeof en;

const sv: Record<ImportErrorKey, string> = {
  emptyFile: 'Filen är tom. Kopiera en fil från exempelkursen och fyll i den.',
  textOutsideSection: 'Texten står före den första sektionen. Börja filen med en rad som "=== Lesson ===".',
  unknownSection: 'Det finns ingen sektion "{name}". Använd en av: {known}.',
  duplicateSection: 'Sektionen "{name}" finns redan i filen. Ta bort den ena eller flytta den till en egen fil.',
  missingSection: 'Lektionen saknar sektionen "=== {name} ===" med text. Lägg till den.',
  needsLesson: '"{name}" hör till en lektion. Lägg till sektionen "=== Lesson ===" i filen.',
  unknownField: 'Det finns inget fält "{name}" här. Kontrollera stavningen, eller formulera om raden om den hör till en text.',
  duplicateField: '"{name}:" finns redan i sektionen. Ta bort det ena, eller formulera om raden om den hör till en text.',
  needsLanguage: 'Skriv "{name} (sv):" eller "{name} (en):". Formulera om raden om den hör till en text.',
  missingField: 'Lägg till "{name}:" med ett värde.',
  unexpectedText: 'Raden hör inte till något fält. "{name}" får bara vara en rad.',
  textOutsideField: 'Texten står inte i något fält. Börja raden med ett fältnamn, till exempel "{name}:".',
  tooLong: '"{name}" är längre än {max} tecken. Korta texten.',
  type: 'Typen "{value}" finns inte. Använd mc, tf, numeric eller symbolic.',
  aiGraded: 'aiGraded-frågor kan inte importeras: AI-handledaren är avstängd. Skriv om frågan som mc, tf, numeric eller symbolic.',
  notForType: '"{name}" gäller inte för en fråga av typen {type}. Lämna fältet tomt.',
  topicName: 'Skriv ämnet "{value}" som "svenskt namn / engelskt namn", med ";" mellan ämnena. Ett namn får inte innehålla " / " eller ";".',
  topicCount: 'Ange högst {max} ämnen.',
  optionCount: 'Ange 2 till 10 svarsalternativ, ett per rad. Nu är de {count}.',
  optionTwice: 'Svarsalternativet "{value}" finns två gånger. Ändra eller ta bort det ena.',
  optionTooLong: 'Svarsalternativet är längre än 64 tecken. Korta det, eller flytta texten till frågan och använd A, B, C som alternativ.',
  mcKey: 'Facit "{value}" är inte ett av svarsalternativen. Kopiera det rätta alternativet exakt.',
  tfKey: 'Facit till en sant/falskt-fråga är true eller false, inte "{value}".',
  decimalComma: 'Skriv "{value}" med decimalpunkt, inte decimalkomma.',
  number: '"{name}" måste vara ett tal som 2.5 eller -3, inte "{value}".',
  notNegative: '"{name}" får inte vara negativt.',
  range: '"{name}" måste vara ett heltal från {min} till {max}, inte "{value}".',
  passMark: 'Godkäntgränsen måste vara en procentsats över 0 och högst 100, utan %-tecken, inte "{value}".',
  symbolicKey: 'Rättaren kan inte läsa "{part}" i facit. Använd variabler med en bokstav och * mellan dem, ^ för potenser, ( ) i par, decimalpunkt och de här funktionerna: {functions}.',
  maths: 'Formeln "{source}" är inte giltig. Rätta LaTeX-koden.',
  curlyQuotes: 'Widgetlistan har typografiska citattecken. Byt dem mot raka citattecken ("), och skriv filen i en ren textredigerare.',
  backslash: 'Skriv varje omvänt snedstreck två gånger i en widgetlista: "\\\\frac", inte "\\frac".',
  widgetsJson: 'Widgetlistan är inte giltig JSON. Kontrollera kommatecken, citattecken och parenteser på den här raden och raden före.',
  widgetsList: 'Widgetarna måste vara en JSON-lista, [ ... ], med högst 50 widgetar inom { }.',
  widget: 'Widget {index} är inte giltig: {detail}.',
  widgetMissing: 'Det finns ingen widget {index} i "{name}". Den första widgeten har nummer 0.',
};

export interface ImportError {
  /** Counted from 1, as text editors do. */
  line: number;
  key: ImportErrorKey;
  values: Record<string, string>;
}
export type ImportResult = { ok: true; file: ImportFile } | { ok: false; errors: ImportError[] };

export const importErrorText = (locale: Lang, { key, values }: Pick<ImportError, 'key' | 'values'>): string =>
  ({ en, sv })[locale][key].replace(/\{(\w+)\}/g, (placeholder, name: string) => values[name] ?? placeholder);

type Kind = 'lesson' | 'body' | 'widgets' | 'exercise' | 'examQuestion' | 'exam';
const SECTIONS: Record<string, Kind> = {
  Lesson: 'lesson', 'Body (sv)': 'body', 'Body (en)': 'body', 'Widgets (sv)': 'widgets', 'Widgets (en)': 'widgets',
  Exercise: 'exercise', 'Exam question': 'examQuestion', Exam: 'exam',
};
const QUESTION = ['Type', 'Topics', 'Question (sv)', 'Question (en)', 'Options', 'Answer key', 'Tolerance', 'Units', 'Solution (sv)', 'Solution (en)'];
const FIELDS: Record<Kind, readonly string[]> = {
  lesson: ['Title (sv)', 'Title (en)', 'Chapter (sv)', 'Chapter (en)'],
  body: [],
  widgets: [],
  exercise: QUESTION,
  examQuestion: QUESTION,
  exam: ['Title (sv)', 'Title (en)', 'Minutes', 'Questions', 'Pass mark', 'Topics'],
};

/** Consecutive lines from the file, the first of them line number `line`. */
interface Text {
  line: number;
  lines: string[];
}
interface Section extends Text {
  name: string;
  kind: Kind;
  fields: Map<string, Text>;
}
type Report = (line: number, key: ImportErrorKey, values?: Record<string, string | number>) => void;

const isBlank = (line: string) => line.trim() === '';
/** `\s` matches the non-breaking spaces that word processors and web pages leave behind. */
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** A line that looks like `Name:` or `Name (sv):`. */
const LABEL = /^(\p{L}[\p{L}\s]{0,30}?(?:\s*\(\s*(?:sv|en)\s*\))?)\s*:/iu;
const labelOf = (line: string) => {
  const label = LABEL.exec(line)?.[1];
  return label === undefined ? undefined : plain(label.replace('(', ' (').replace(/\(\s+/, '(').replace(/\s+\)/, ')'));
};

/** The lines without the blank ones around them, as typed. */
function trimmed({ line, lines }: Text): Text {
  const first = lines.findIndex((l) => !isBlank(l));
  return first === -1 ? { line, lines: [] } : { line: line + first, lines: lines.slice(first, lines.findLastIndex((l) => !isBlank(l)) + 1) };
}

function split(text: string, report: Report): Section[] {
  const sections: Section[] = [];
  let section: Section | undefined;
  let field: Text | undefined;
  let outside = false;
  text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).forEach((raw, i) => {
    const line = i + 1;
    const heading = /^===\s*(.*?)\s*===\s*$/.exec(raw)?.[1];
    if (heading !== undefined) {
      const name = Object.keys(SECTIONS).find((s) => same(s, labelOf(`${heading}:`) ?? ''));
      const kind = name === undefined ? undefined : SECTIONS[name];
      if (name !== undefined && kind !== undefined) {
        const repeats = kind === 'exercise' || kind === 'examQuestion';
        if (!repeats && sections.some((s) => s.name === name)) report(line, 'duplicateSection', { name });
        section = { name, kind, line: line + 1, lines: [], fields: new Map() };
        field = undefined;
        sections.push(section);
        return;
      }
      // Reported inside a body too: a misspelt heading would otherwise turn the rest of the file into lesson text.
      return report(line, 'unknownSection', { name: plain(heading), known: Object.keys(SECTIONS).join(', ') });
    }
    if (section === undefined) {
      if (!isBlank(raw) && !outside) report(line, 'textOutsideSection');
      outside ||= !isBlank(raw);
      return;
    }
    if (section.kind === 'body' || section.kind === 'widgets') return void section.lines.push(raw);

    const known = FIELDS[section.kind];
    const label = labelOf(raw);
    const name = known.find((f) => same(f, label ?? ''));
    const bilingual = known.find((f) => label !== undefined && same(f, `${label} (sv)`));
    if (name !== undefined || bilingual !== undefined) {
      field = { line, lines: [raw.slice(raw.indexOf(':') + 1)] };
      if (name === undefined) report(line, 'needsLanguage', { name: (bilingual ?? '').replace(' (sv)', '') });
      else if (section.fields.has(name)) report(line, 'duplicateField', { name });
      else section.fields.set(name, field);
    } else if (label !== undefined && (field === undefined || label.endsWith(')'))) {
      report(line, 'unknownField', { name: label });
      field = { line, lines: [] };
    } else if (field !== undefined) field.lines.push(raw);
    else if (!isBlank(raw)) report(line, 'textOutsideField', { name: known[0] ?? '' });
  });
  return sections;
}

/** Reads one section's fields; a missing one is reported at the section's heading. */
function reader(section: Section, report: Report) {
  const heading = section.line - 1;
  const lineOf = (name: string) => section.fields.get(name)?.line ?? heading;
  const missing = (name: string, required: boolean) => void (required && report(lineOf(name), 'missingField', { name }));

  function one(name: string, required = true, max?: number): string | undefined {
    const { line, lines } = trimmed(section.fields.get(name) ?? { line: heading, lines: [] });
    lines.forEach((l, i) => {
      if (i === 0 || isBlank(l)) return;
      const label = labelOf(l);
      if (label === undefined) report(line + i, 'unexpectedText', { name });
      else report(line + i, 'unknownField', { name: label });
    });
    const value = plain(lines[0] ?? '');
    if (value === '') return missing(name, required);
    if (max !== undefined && value.length > max) report(line, 'tooLong', { name, max });
    return value;
  }

  function markdown(name: string, max = Infinity): string {
    const text = trimmed(section.fields.get(name) ?? { line: heading, lines: [] });
    const value = text.lines.join('\n').trim();
    if (value === '') missing(name, true);
    if (value.length > max) report(text.line, 'tooLong', { name, max });
    checkMaths(renderMarkdown(value), text, report);
    return value;
  }

  const both = (read: (name: string) => string | undefined, name: string): Names => ({ sv: read(`${name} (sv)`) ?? '', en: read(`${name} (en)`) ?? '' });

  function topics(required: boolean, max: number): Names[] {
    const value = one('Topics', required) ?? '';
    const found = new Map<string, Names>();
    for (const topic of value.split(';').map(plain).filter((t) => t !== '')) {
      const [svName = '', enName = '', ...more] = topic.split(' / ').map(plain);
      if (svName === '' || enName === '' || more.length > 0) report(lineOf('Topics'), 'topicName', { value: topic });
      else if (svName.length > 200 || enName.length > 200) report(lineOf('Topics'), 'tooLong', { name: topic, max: 200 });
      found.set(topic, { sv: svName, en: enName });
    }
    if (value !== '' && found.size === 0) missing('Topics', required);
    if (found.size > max) report(lineOf('Topics'), 'topicCount', { max });
    return [...found.values()];
  }

  return { one, markdown, both, topics, lineOf };
}

const NUMBER = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i;
function numberOf(value: string, name: string, line: number, report: Report): number {
  if (/^-?\d+,\d+$/.test(value)) report(line, 'decimalComma', { value });
  else if (!NUMBER.test(value) || !Number.isFinite(Number(value))) report(line, 'number', { name, value });
  return Number(value);
}

// The rules of services/grader/api/grade.py: FUNCTIONS, SUPERSCRIPT, TYPED and TOKEN. import-file.test.ts compares the
// functions with that file; the patterns must be changed in both by hand.
export const GRADER_FUNCTIONS = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'exp', 'log', 'sqrt', 'ln', 'abs', 'pi', 'e'];
const SUPERSCRIPT = /[²³]+(?!\s*(?:\^|\*\*))/g;
const TYPED: Record<string, string> = { π: ' pi ', '·': ' * ', '×': ' * ', '−': '-' };
const TOKEN = /\s*(?:(?:[0-9]+\.?[0-9]*(?:[eE][-+]?[0-9]+)?|\.[0-9]+)|([A-Za-z]+(?![0-9]))|(\*\*|[-+*/^(),]))/y;

/**
 * The first part of a symbolic key that the grader cannot read. It checks characters, names and brackets only: the
 * grader can still refuse a key such as `x+`.
 */
function unreadablePart(key: string): string | undefined {
  const text = key
    .replace(SUPERSCRIPT, (s) => `^${s.replaceAll('²', '2').replaceAll('³', '3')} `)
    .replace(/[π·×−]/g, (c) => TYPED[c] ?? c)
    .trim();
  const doubled = /\*\s+\*/.exec(text)?.[0];
  if (doubled !== undefined) return doubled;
  let depth = 0;
  for (TOKEN.lastIndex = 0; TOKEN.lastIndex < text.length; ) {
    const at = TOKEN.lastIndex;
    const token = TOKEN.exec(text);
    const [, name, sign] = token ?? [];
    if (sign === '(') depth += 1;
    if (sign === ')') depth -= 1;
    // A comma separates a function's arguments, so outside brackets it is a decimal comma or a second answer.
    const readable = token !== null && depth >= 0 && !(sign === ',' && depth === 0) && (name === undefined || name.length === 1 || GRADER_FUNCTIONS.includes(name));
    if (!readable) return /^\s*([A-Za-z]+[0-9]*|.)/u.exec(text.slice(at))?.[1] ?? text;
  }
  return depth > 0 ? '(' : undefined;
}

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'", '&#39;': "'", '&amp;': '&' };
/** KaTeX marks a formula it cannot parse with a class, and an unknown command with its error colour. */
const MATHS_ERROR = /class="(?:katex-error|qm-math-error)"[^>]*>([^<]*)<|mathcolor="#cc0000"><mtext>(\\[^<]+)</g;

/** Reports each formula the renderer refused, at its line. `typed` turns a formula into the way the file spells it. */
function checkMaths(html: string, text: Text, report: Report, typed = (source: string) => source): void {
  const all = text.lines.join('\n');
  let from = 0;
  for (const [, formula, command] of html.matchAll(MATHS_ERROR)) {
    const source = (formula ?? command ?? '').replace(/&(?:lt|gt|quot|#x27|#39|amp);/g, (e) => ENTITIES[e] ?? e);
    const at = all.indexOf(typed(source), from);
    if (at !== -1) from = at + 1;
    report(text.line + all.slice(0, Math.max(at, 0)).split('\n').length - 1, 'maths', { source: plain(source) });
  }
}

const JSON_STRING = /"(?:[^"\\\n]|\\.)*"/g;
const CURLY = /[“”„‟]/;
// `\frac`, `\to`, `\beta` and `\rho` are valid JSON escapes, so they would silently lose their first letters.
const SINGLE_BACKSLASH = /(?<!\\)(?:\\\\)*\\(?:[^"\\/bfnrtu]|u(?![0-9a-f]{4})|[bfrt][a-z]|n(?:eq?|abla|u|ot)(?![a-z]))/i;

/** The line of a syntax error: JSON strings never span lines, so the first line that cannot be continued has it. */
function brokenLine(lines: readonly string[]): number {
  const at = lines.findIndex((_, i) => {
    const start = lines.slice(0, i + 1).join('\n');
    try {
      JSON.parse(start);
      return false;
    } catch (error) {
      const { message } = error as Error;
      const incomplete = message.includes('end of JSON input') || new RegExp(`at position ${start.length}\\b`).test(message);
      return !incomplete || message.startsWith('Unterminated');
    }
  });
  return at === -1 ? lines.length - 1 : at;
}

function widgetsOf(section: Section, report: Report): Record<string, unknown>[] | undefined {
  const text = trimmed(section);
  const { line, lines } = text;
  if (lines.length === 0) return undefined;
  const all = lines.join('\n');
  const lineAt = (offset: number) => line + all.slice(0, offset).split('\n').length - 1;

  const backslash = lines.flatMap((l, i) => (SINGLE_BACKSLASH.test(l) ? [i] : []));
  for (const i of backslash) report(line + i, 'backslash');
  // Strings blanked out, so that brackets and quotes in a caption do not count.
  const code = all.replace(JSON_STRING, (s) => ' '.repeat(s.length));
  let valid = true;
  try {
    JSON.parse(all);
  } catch {
    valid = false;
  }
  if (!valid) {
    // Curly quotes inside a straight-quoted caption are fine, so they are not the error unless they are on its line.
    const broken = brokenLine(lines);
    const outside = code.search(CURLY);
    if (outside !== -1) report(lineAt(outside), 'curlyQuotes');
    else if (CURLY.test(lines[broken] ?? '')) report(line + broken, 'curlyQuotes');
    else if (backslash.length === 0) report(line + broken, 'widgetsJson');
    return undefined;
  }
  const widgets = parseWidgets(all);
  if (widgets === undefined) return void report(line, 'widgetsList');
  if (backslash.length > 0) return widgets;

  const starts: number[] = [];
  let depth = 0;
  for (const { 0: bracket, index } of code.matchAll(/[[{\]}]/g)) {
    if (bracket === '{' && depth === 1) starts.push(index);
    depth += bracket === '[' || bracket === '{' ? 1 : -1;
  }
  widgets.forEach((raw, index) => {
    const start = starts[index] ?? 0;
    const parsed = parseWidget(raw);
    if (!parsed.ok) return parsed.errors.forEach((detail) => report(lineAt(start), 'widget', { index, detail }));
    const { widget } = parsed;
    const from = lineAt(start);
    const source = { line: from, lines: lines.slice(from - line) };
    for (const markdown of [...(widget.type === 'steps' ? widget.steps : []), widget.caption ?? '']) {
      checkMaths(renderMarkdown(markdown), source, report, (s) => JSON.stringify(s).slice(1, -1));
    }
  });
  return widgets;
}

function lessonOf(section: Section, sections: readonly Section[], report: Report): NonNullable<ImportFile['lesson']> {
  const { one, both, lineOf } = reader(section, report);
  const title = both((name) => one(name, true, 200), 'Title');
  const hasChapter = ['Chapter (sv)', 'Chapter (en)'].some((name) => section.fields.get(name)?.lines.some((l) => !isBlank(l)));
  const chapter = hasChapter ? both((name) => one(name, true, 200), 'Chapter') : undefined;
  const version = (lang: Lang): ImportVersion => {
    const text = trimmed(sections.find((s) => s.name === `Body (${lang})`) ?? { line: lineOf(''), lines: [] });
    if (text.lines.length === 0) report(lineOf(''), 'missingSection', { name: `Body (${lang})` });
    checkMaths(renderMarkdown(text.lines.join('\n')), text, report);
    const written = sections.find((s) => s.name === `Widgets (${lang})`);
    const errors = { count: 0 };
    const widgets = written && widgetsOf(written, (...args) => ((errors.count += 1), report(...args)));
    // With a broken widget list, every placeholder would look wrong too.
    if (errors.count === 0) {
      text.lines.forEach((l, i) => {
        const index = /^\s*\{\{widget:(\d+)\}\}\s*$/.exec(l)?.[1];
        if (index !== undefined && Number(index) >= (widgets?.length ?? 0)) report(text.line + i, 'widgetMissing', { index, name: `Widgets (${lang})` });
      });
    }
    return { body: text.lines.join('\n'), ...(widgets && widgets.length > 0 ? { widgets } : {}) };
  };
  return { title, ...(chapter ? { chapter } : {}), versions: { sv: version('sv'), en: version('en') } };
}

const TYPES = ['mc', 'tf', 'numeric', 'symbolic'] as const;

function questionOf(section: Section, report: Report): ImportQuestion {
  const { one, markdown, both, topics, lineOf } = reader(section, report);
  const typed = one('Type');
  const type = TYPES.find((t) => same(t, typed ?? ''));
  if (typed !== undefined && type === undefined) {
    if (same(typed, 'aiGraded')) report(lineOf('Type'), 'aiGraded');
    else report(lineOf('Type'), 'type', { value: typed });
  }
  const only = (name: string, allowed: (typeof TYPES)[number]) => {
    if (type === undefined || type === allowed) return true;
    if (section.fields.get(name)?.lines.some((l) => !isBlank(l))) report(lineOf(name), 'notForType', { name, type });
    return false;
  };

  const base = {
    stem: both((name) => markdown(name), 'Question'),
    solution: both((name) => markdown(name, 20_000), 'Solution'),
    topics: topics(true, 20),
  };
  const options = only('Options', 'mc') ? optionsOf(section, type === 'mc', report) : undefined;
  const tolerance = only('Tolerance', 'numeric') ? one('Tolerance', false) : undefined;
  const units = only('Units', 'numeric') ? one('Units', false, 32) : undefined;
  const value = one('Answer key') ?? '';
  const line = lineOf('Answer key');
  const allowed = tolerance === undefined ? undefined : numberOf(tolerance, 'Tolerance', lineOf('Tolerance'), report);
  if (allowed !== undefined && allowed < 0) report(lineOf('Tolerance'), 'notNegative', { name: 'Tolerance' });

  let answerKey: ImportQuestion['answerKey'] = value;
  if (value !== '' && type === 'mc') {
    if (options && options.length > 0 && !options.includes(value)) report(line, 'mcKey', { value });
    answerKey = [value];
  } else if (value !== '' && type === 'tf') {
    if (!same(value, 'true') && !same(value, 'false')) report(line, 'tfKey', { value });
    answerKey = same(value, 'true');
  } else if (value !== '' && type === 'numeric') {
    answerKey = numberOf(value, 'Answer key', line, report);
  } else if (value !== '' && type === 'symbolic') {
    if (value.length > 500) report(line, 'tooLong', { name: 'Answer key', max: 500 });
    const part = unreadablePart(value);
    if (part !== undefined) report(line, 'symbolicKey', { part, functions: GRADER_FUNCTIONS.join(', ') });
  }
  return {
    type: type ?? 'mc',
    ...base,
    answerKey,
    ...(type === 'mc' && options ? { options } : {}),
    ...(allowed === undefined ? {} : { tolerance: allowed }),
    ...(units === undefined ? {} : { units }),
  };
}

function optionsOf(section: Section, required: boolean, report: Report): string[] {
  const field = section.fields.get('Options');
  const options: string[] = [];
  field?.lines.forEach((raw, i) => {
    const option = plain(raw);
    if (option === '') return;
    const line = field.line + i;
    if (options.includes(option)) report(line, 'optionTwice', { value: option });
    if (option.length > 64) report(line, 'optionTooLong');
    checkMaths(renderInline(option), { line, lines: [option] }, report);
    options.push(option);
  });
  if (required && (options.length < 2 || options.length > 10)) report(field?.line ?? section.line - 1, 'optionCount', { count: options.length });
  return options;
}

function templateOf(section: Section, report: Report): ImportExamTemplate {
  const { one, both, topics, lineOf } = reader(section, report);
  const whole = (name: string, max: number) => {
    const value = one(name);
    if (value !== undefined && !(/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= max)) report(lineOf(name), 'range', { name, min: 1, max, value });
    return Number(value);
  };
  const title = both((name) => one(name, true, 200), 'Title');
  const minutes = whole('Minutes', TEMPLATE_MAX_MINUTES);
  const questionCount = whole('Questions', 100);
  const pass = one('Pass mark');
  if (pass !== undefined && !(/^\d+(\.\d+)?$/.test(pass) && Number(pass) > 0 && Number(pass) <= 100)) report(lineOf('Pass mark'), 'passMark', { value: pass });
  const names = topics(false, 50);
  return { title, durationSec: minutes * 60, questionCount, passRatio: Number(pass) / 100, ...(names.length > 0 ? { topics: names } : {}) };
}

/**
 * One import file as the import route's body, or every problem in it, in file order.
 * The route still has to check what needs the database or content's own rules: raw HTML and unsafe links
 * (`assertSafeContent`), the lesson length (`lessonOverflow`), and names that already exist in the course.
 */
export function parseImportFile(text: string): ImportResult {
  const errors: ImportError[] = [];
  const report: Report = (line, key, values = {}) =>
    void errors.push({ line, key, values: Object.fromEntries(Object.entries(values).map(([name, value]) => [name, String(value)])) });

  const sections = split(text, report);
  if (sections.length === 0 && errors.length === 0) report(1, 'emptyFile');
  const lesson = sections.find((s) => s.kind === 'lesson');
  if (lesson === undefined) {
    const orphan = sections.find((s) => s.kind === 'body' || s.kind === 'widgets' || s.kind === 'exercise');
    if (orphan) report(orphan.line - 1, 'needsLesson', { name: orphan.name });
  }
  const questions = (kind: Kind) => sections.filter((s) => s.kind === kind).map((s) => questionOf(s, report));
  const exam = sections.find((s) => s.kind === 'exam');
  const exercises = questions('exercise');
  const examQuestions = questions('examQuestion');
  const file: ImportFile = {
    ...(lesson ? { lesson: lessonOf(lesson, sections, report) } : {}),
    ...(exercises.length > 0 ? { exercises } : {}),
    ...(examQuestions.length > 0 ? { examQuestions } : {}),
    ...(exam ? { examTemplate: templateOf(exam, report) } : {}),
  };
  return errors.length === 0 ? { ok: true, file } : { ok: false, errors: errors.sort((a, b) => a.line - b.line) };
}
