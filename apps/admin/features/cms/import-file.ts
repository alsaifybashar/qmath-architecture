import type { ExamQuestionInput, ExerciseInput } from '@qmath/modules/content/admin';
import { DIFFICULTY_LEVELS } from '@qmath/contracts/events/difficulty';
import { parseWidget, renderInline, renderMarkdown } from '@qmath/render';
import { TEMPLATE_MAX_MINUTES } from './template';
import { readVariables } from './variables-text';
import { parseWidgets } from './widgets';

/** Course files as authors write them (docs/operations/authoring-guide.md, docs/operations/sample-course/). */

type Lang = 'en' | 'sv';
export type Names = Record<Lang, string>;
export interface ImportVersion {
  body: string;
  widgets?: Record<string, unknown>[];
}
/** `questionSchema` of content's CMS routes, with topic names for `topicIds`. */
export type ImportQuestion = Pick<ExamQuestionInput, 'type' | 'stem' | 'answerKey' | 'tolerance' | 'units' | 'options' | 'variables' | 'hints' | 'answerRule' | 'typicalErrors'> & { solution: Names; topics: Names[] };
/** Only an exercise has a level (LRN-57). */
export type ImportExercise = ImportQuestion & Pick<ExerciseInput, 'difficulty'>;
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
  /** Without `buildsOn` the topic keeps its links. */
  topics?: { title: Names; buildsOn?: Names[] }[];
  lesson?: { title: Names; chapter?: Names; versions: Record<Lang, ImportVersion> };
  exercises?: ImportExercise[];
  examQuestions?: ImportQuestion[];
  examTemplate?: ImportExamTemplate;
}

const en = {
  emptyFile: 'The file is empty. Copy a file from the sample course and fill it in.',
  textOutsideSection: 'This text is before the first section. Start the file with a line such as "=== Lesson ===".',
  unknownSection: 'There is no section "{name}". Use one of: {known}. If the line is part of a text, reword it.',
  answerKeyInBody: 'A lesson text cannot have a line that starts with "Answer key:". The section line of the question above it is missing or misspelt: write "=== Exercise ===" or "=== Exam question ===". If the line is part of the text, reword it.',
  headingForm: 'Write this section line exactly as "=== {name} ===", with nothing before or after it.',
  duplicateSection: 'The section "{name}" is already in this file. Remove one, or move it to a file of its own.',
  missingSection: 'The lesson has no "=== {name} ===" section with text. Add it.',
  needsLesson: '"{name}" belongs to a lesson. Add a "=== Lesson ===" section to the file.',
  unknownField: 'There is no field "{name}" here. Check the spelling, or reword the line if it is part of a text.',
  duplicateField: '"{name}:" is already in this section. Remove one, or reword the line if it is part of a text.',
  misspeltField: 'Did you mean the field "{name}:"? Write it exactly so, with a colon. If the line is part of a text, reword it.',
  hintNumber: 'A question has at most three hints: "Hint 1", "Hint 2" and "Hint 3". Remove this one, or reword the line if it is part of a text.',
  hintPlaceholder: 'A hint cannot hold {{...}}, because it is shown before the random numbers are drawn. Write it without them.',
  typicalPlaceholder: 'The text of a typical error cannot hold {{...}}, because random numbers do not work with typical errors yet. Write it without them.',
  typicalNumber: 'A question has at most five typical errors, "Typical error 1" to "Typical error 5". Remove this one, or reword the line if it is part of a text.',
  afterSolution: '"{name}:" comes after a solution. Move it above the solutions, or reword the line if it is part of the text.',
  needsLanguage: 'Write "{name} (sv):" or "{name} (en):". If the line is part of a text, reword it.',
  missingField: 'Add "{name}:" with a value.',
  unexpectedText: 'This line does not belong to any field. "{name}" takes one line only.',
  textOutsideField: 'This text is not in a field. Start the line with a field name, such as "{name}:".',
  tooLong: '"{name}" is longer than {max} characters. Shorten it.',
  type: 'The type "{value}" does not exist. Use mc, tf, numeric or symbolic.',
  aiGraded: 'aiGraded questions cannot be imported: the AI tutor is off. Rewrite the question as mc, tf, numeric or symbolic.',
  difficulty: 'The difficulty "{value}" does not exist. Use easy, medium or hard, or leave the field out.',
  notForType: '"{name}" does not apply to a question of type {type}. Leave it empty.',
  topicName: 'Write the topic "{value}" as "Swedish name / English name", with ";" between topics. A name cannot contain " / " or ";".',
  topicCount: 'Give at most {max} topics.',
  oneTopic: 'Write one topic here. Each topic has a "=== Topic ===" section of its own.',
  topicTwice: 'The topic "{name}" already has a section in this file. Remove one of them.',
  randomLine: '"{value}" cannot be read. Write one random number on each line, such as "a = 2 to 9" or "b = -5 to 5 step 0.5 not 0, 1": a name of letters, an ordinary minus sign, decimals with a point, and a space after each comma.',
  randomCount: 'A file can have at most {max} questions with random numbers. Move this one and those after it to another file.',
  optionCount: 'Give 2 to 10 options, one per line. There are {count}.',
  optionTwice: 'The option "{value}" is there twice. Change or remove one.',
  optionTooLong: 'The option is longer than 64 characters. Shorten it, or move the text to the question and use A, B, C as options.',
  mcKey: 'The answer key "{value}" is not one of the options. Copy the right option exactly.',
  tfKey: 'The answer key of a true/false question is true or false, not "{value}".',
  decimalComma: 'Write "{value}" with a decimal point, not a comma.',
  number: '"{name}" must be a number such as 2.5 or -3, not "{value}".',
  notNegative: '"{name}" cannot be negative.',
  range: '"{name}" must be a whole number from {min} to {max}, not "{value}".',
  passMark: 'The pass mark must be a percentage from 1 to 100, without the % sign, not "{value}".',
  symbolicKey: 'The grader cannot read "{part}". Use one-letter variables with * between them, ^ for powers, ( ) in pairs, a decimal point and these functions: {functions}.',
  spacedNumber: 'The grader reads "{part}" as two numbers to multiply. Write a number without spaces, such as 10000, or put * between two numbers.',
  ambiguousKey: 'The grader can misread "{part}". Add brackets or * to show what belongs together, for example e^(2*x), 1/(2*x), x^(1/2), (x^3)/2 or sin(x)^2.',
  unclearComma: 'The comma in "{part}" can be read in two ways. Write a decimal with a point, such as 2.5, and a large number without a comma, such as 10000. A logarithm with another base has a comma and a space: log(8, 2).',
  plainMaths: 'Students would see "{source}" as plain text. Write maths as $...$ or $$...$$, with no space just inside single dollar signs and no digit right after the closing one. Write a dollar sign as \\$.',
  maths: 'The formula "{source}" is not valid. Correct the LaTeX.',
  curlyQuotes: 'The widget list has curly quotes. Replace them with straight quotes ("), and write the file in a plain-text editor.',
  backslash: 'In a widget list, write every backslash twice: "\\\\frac", not "\\frac".',
  widgetsJson: 'The widget list is not valid JSON. Check the commas, quotes and brackets on this line and the line before.',
  widgetsList: 'The widgets must be a JSON list, [ ... ], of at most 50 widgets in { }.',
  widget: 'Widget {index} is not valid: {detail}.',
  widgetPlace: 'Students would see this line as text. Write {{widget:0}}, with the number of the widget, alone on its line and with an empty line before and after it. Only a lesson text can have widgets.',
  widgetMissing: 'There is no widget {index} in "{name}". The first widget is number 0.',
};
export type ImportErrorKey = keyof typeof en;

const sv: Record<ImportErrorKey, string> = {
  emptyFile: 'Filen är tom. Kopiera en fil från exempelkursen och fyll i den.',
  textOutsideSection: 'Texten står före den första sektionen. Börja filen med en rad som "=== Lesson ===".',
  unknownSection: 'Det finns ingen sektion "{name}". Använd en av: {known}. Formulera om raden om den hör till en text.',
  answerKeyInBody: 'En lektionstext får inte ha en rad som börjar med "Answer key:". Sektionsraden för frågan ovanför saknas eller är felstavad: skriv "=== Exercise ===" eller "=== Exam question ===". Formulera om raden om den hör till texten.',
  headingForm: 'Skriv sektionsraden exakt som "=== {name} ===", utan något före eller efter.',
  duplicateSection: 'Sektionen "{name}" finns redan i filen. Ta bort den ena eller flytta den till en egen fil.',
  missingSection: 'Lektionen saknar sektionen "=== {name} ===" med text. Lägg till den.',
  needsLesson: '"{name}" hör till en lektion. Lägg till sektionen "=== Lesson ===" i filen.',
  unknownField: 'Det finns inget fält "{name}" här. Kontrollera stavningen, eller formulera om raden om den hör till en text.',
  duplicateField: '"{name}:" finns redan i sektionen. Ta bort det ena, eller formulera om raden om den hör till en text.',
  misspeltField: 'Menade du fältet "{name}:"? Skriv det exakt så, med kolon. Formulera om raden om den hör till en text.',
  hintNumber: 'En fråga har högst tre ledtrådar: "Hint 1", "Hint 2" och "Hint 3". Ta bort den här, eller formulera om raden om den hör till en text.',
  hintPlaceholder: 'En ledtråd kan inte innehålla {{...}}, eftersom den visas innan slumptalen dras. Skriv den utan dem.',
  typicalPlaceholder: 'Texten till ett typiskt fel kan inte innehålla {{...}}, eftersom slumptal inte fungerar med typiska fel än. Skriv den utan dem.',
  typicalNumber: 'En fråga har högst fem typiska fel, "Typical error 1" till "Typical error 5". Ta bort det här, eller formulera om raden om den hör till en text.',
  afterSolution: '"{name}:" står efter en lösning. Flytta det till före lösningarna, eller formulera om raden om den hör till texten.',
  needsLanguage: 'Skriv "{name} (sv):" eller "{name} (en):". Formulera om raden om den hör till en text.',
  missingField: 'Lägg till "{name}:" med ett värde.',
  unexpectedText: 'Raden hör inte till något fält. "{name}" får bara vara en rad.',
  textOutsideField: 'Texten står inte i något fält. Börja raden med ett fältnamn, till exempel "{name}:".',
  tooLong: '"{name}" är längre än {max} tecken. Korta texten.',
  type: 'Typen "{value}" finns inte. Använd mc, tf, numeric eller symbolic.',
  aiGraded: 'aiGraded-frågor kan inte importeras: AI-handledaren är avstängd. Skriv om frågan som mc, tf, numeric eller symbolic.',
  difficulty: 'Svårighetsgraden "{value}" finns inte. Använd easy, medium eller hard, eller utelämna fältet.',
  notForType: '"{name}" gäller inte för en fråga av typen {type}. Lämna fältet tomt.',
  topicName: 'Skriv ämnet "{value}" som "svenskt namn / engelskt namn", med ";" mellan ämnena. Ett namn får inte innehålla " / " eller ";".',
  topicCount: 'Ange högst {max} ämnen.',
  oneTopic: 'Skriv ett ämne här. Varje ämne har en egen sektion "=== Topic ===".',
  topicTwice: 'Ämnet "{name}" har redan en sektion i filen. Ta bort en av dem.',
  randomLine: '"{value}" går inte att läsa. Skriv ett slumptal per rad, till exempel "a = 2 to 9" eller "b = -5 to 5 step 0.5 not 0, 1": ett namn av bokstäver, ett vanligt minustecken, decimaler med punkt och ett mellanslag efter varje komma.',
  randomCount: 'En fil kan ha högst {max} frågor med slumptal. Flytta den här och de som följer till en annan fil.',
  optionCount: 'Ange 2 till 10 svarsalternativ, ett per rad. Nu är de {count}.',
  optionTwice: 'Svarsalternativet "{value}" finns två gånger. Ändra eller ta bort det ena.',
  optionTooLong: 'Svarsalternativet är längre än 64 tecken. Korta det, eller flytta texten till frågan och använd A, B, C som alternativ.',
  mcKey: 'Facit "{value}" är inte ett av svarsalternativen. Kopiera det rätta alternativet exakt.',
  tfKey: 'Facit till en sant/falskt-fråga är true eller false, inte "{value}".',
  decimalComma: 'Skriv "{value}" med decimalpunkt, inte decimalkomma.',
  number: '"{name}" måste vara ett tal som 2.5 eller -3, inte "{value}".',
  notNegative: '"{name}" får inte vara negativt.',
  range: '"{name}" måste vara ett heltal från {min} till {max}, inte "{value}".',
  passMark: 'Godkäntgränsen måste vara en procentsats från 1 till 100, utan %-tecken, inte "{value}".',
  symbolicKey: 'Rättaren kan inte läsa "{part}". Använd variabler med en bokstav och * mellan dem, ^ för potenser, ( ) i par, decimalpunkt och de här funktionerna: {functions}.',
  spacedNumber: 'Rättaren läser "{part}" som två tal som ska multipliceras. Skriv ett tal utan mellanslag, till exempel 10000, eller sätt * mellan två tal.',
  ambiguousKey: 'Rättaren kan missförstå "{part}". Lägg till parenteser eller * som visar vad som hör ihop, till exempel e^(2*x), 1/(2*x), x^(1/2), (x^3)/2 eller sin(x)^2.',
  unclearComma: 'Kommat i "{part}" kan läsas på två sätt. Skriv ett decimaltal med punkt, till exempel 2.5, och ett stort tal utan komma, till exempel 10000. En logaritm med en annan bas har ett komma och ett mellanslag: log(8, 2).',
  plainMaths: 'Elever skulle se "{source}" som vanlig text. Skriv matematik som $...$ eller $$...$$, utan mellanslag direkt innanför enkla dollartecken och utan siffra direkt efter det avslutande. Skriv ett dollartecken som \\$.',
  maths: 'Formeln "{source}" är inte giltig. Rätta LaTeX-koden.',
  curlyQuotes: 'Widgetlistan har typografiska citattecken. Byt dem mot raka citattecken ("), och skriv filen i en ren textredigerare.',
  backslash: 'Skriv varje omvänt snedstreck två gånger i en widgetlista: "\\\\frac", inte "\\frac".',
  widgetsJson: 'Widgetlistan är inte giltig JSON. Kontrollera kommatecken, citattecken och parenteser på den här raden och raden före.',
  widgetsList: 'Widgetarna måste vara en JSON-lista, [ ... ], med högst 50 widgetar inom { }.',
  widget: 'Widget {index} är inte giltig: {detail}.',
  widgetPlace: 'Elever skulle se raden som text. Skriv {{widget:0}}, med widgetens nummer, ensamt på raden och med en tom rad före och efter. Bara en lektionstext kan ha widgetar.',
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

type Kind = 'topic' | 'lesson' | 'body' | 'widgets' | 'exercise' | 'examQuestion' | 'exam';
const SECTIONS: Record<string, Kind> = {
  Topic: 'topic',
  Lesson: 'lesson', 'Body (sv)': 'body', 'Body (en)': 'body', 'Widgets (sv)': 'widgets', 'Widgets (en)': 'widgets',
  Exercise: 'exercise', 'Exam question': 'examQuestion', Exam: 'exam',
};
const RANDOM = 'Random numbers';
const HINTS = [1, 2, 3].map((n) => `Hint ${n}`);
const HINT_FIELDS = HINTS.flatMap((name) => [`${name} (sv)`, `${name} (en)`]);
const RULE = 'Answer rule';
const TYPICAL = [1, 2, 3, 4, 5].map((n) => `Typical error ${n}`);
const TYPICAL_FIELDS = TYPICAL.flatMap((name) => [name, `${name} (sv)`, `${name} (en)`]);
const DIFFICULTY = 'Difficulty';
const QUESTION = ['Type', 'Topics', 'Question (sv)', 'Question (en)', RANDOM, 'Options', RULE, 'Answer key', 'Tolerance', 'Units', ...TYPICAL_FIELDS, ...HINT_FIELDS, 'Solution (sv)', 'Solution (en)'];
const FIELDS: Record<Kind, readonly string[]> = {
  topic: ['Topic', 'Builds on'],
  lesson: ['Title (sv)', 'Title (en)', 'Chapter (sv)', 'Chapter (en)'],
  body: [],
  widgets: [],
  exercise: [...QUESTION, DIFFICULTY],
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
/** A line that looks like `Name:`, `Name (sv):` or `Name 1 (sv):`. */
const LABEL = /^\s*(\p{L}[\p{L}\s]{0,30}?(?:\s*\d)?(?:\s*\(\s*(?:sv|en)\s*\))?)\s*:/iu;
const labelOf = (line: string) => {
  const label = LABEL.exec(line)?.[1];
  return label === undefined ? undefined : plain(label.replace('(', ' (').replace(/\(\s+/, '(').replace(/\s+\)/, ')'));
};

/** Zero-width spaces and other characters that no editor shows. */
const visible = (text: string) => text.replace(/\p{Cf}/gu, '');

/** Section names compare without `=`, spaces, and what follows the last letter or bracket. */
const sectionKey = (text: string) => visible(text).replace(/[=\s]/g, '').replace(/[^\p{L})]+$/u, '').toLowerCase();

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] ?? 0;
}

/** Optional, so a file without them is complete, and a line that is wrongly read as one or not read as one goes unseen. */
const OPTIONAL = [RANDOM, 'Options', RULE, 'Tolerance', 'Units', DIFFICULTY];

/** The number in `Hint 1: ...`, `**Hint 1 (sv):**` or `Hint 1 sv:`. A solution may say "Hint: ...". */
const hintNumber = (line: string) => /^[\s*_]*hints?\s*(\d+)/iu.exec(line)?.[1];
const typicalNumber = (line: string) => /^[\s*_]*typical\s*errors?\s*(\d+)/iu.exec(line)?.[1];

/** The optional field that a line such as `Tolerence: 0.1`, `**Unit:** m` or `Tolerance = 0.1` probably means. */
function almostField(line: string): string | undefined {
  const hint = hintNumber(line);
  if (hint !== undefined) return `Hint ${hint} (sv)`;
  const typical = typicalNumber(line);
  if (typical !== undefined) return `Typical error ${typical}`;
  const [, word, sign] = /^[\s*_]*(\p{L}[\p{L}\s]*?)\s*(?:\([^)]*\))?[\s*_]*([:=：]|(?=\.?\d))/u.exec(line) ?? [];
  if (word === undefined) return undefined;
  const name = OPTIONAL.find((f) => distance(plain(word).toLowerCase(), f.toLowerCase()) <= (f === 'Tolerance' ? 2 : 1));
  // Without a sign only `Tolerance 0.1` is clear: "Option 1 is wrong" is prose.
  return sign === '' && name !== 'Tolerance' ? undefined : name;
}

/** The lines without the blank ones around them, as typed. */
function trimmed({ line, lines }: Text): Text {
  const first = lines.findIndex((l) => !isBlank(l));
  return first === -1 ? { line, lines: [] } : { line: line + first, lines: lines.slice(first, lines.findLastIndex((l) => !isBlank(l)) + 1) };
}

const WIDGET = /\{\{\s*widget/i;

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
        const repeats = kind === 'topic' || kind === 'exercise' || kind === 'examQuestion';
        if (!repeats && sections.some((s) => s.name === name)) report(line, 'duplicateSection', { name });
        section = { name, kind, line: line + 1, lines: [], fields: new Map() };
        field = undefined;
        sections.push(section);
        return;
      }
      // Reported inside a body too: a misspelt heading would otherwise turn the rest of the file into lesson text.
      return report(line, 'unknownSection', { name: plain(heading), known: Object.keys(SECTIONS).join(', ') });
    }
    const near = raw.includes('=') ? Object.keys(SECTIONS).find((s) => sectionKey(s) === sectionKey(raw)) : undefined;
    if (near !== undefined) return report(line, 'headingForm', { name: near });
    if (/^\s*==.*\p{L}/u.test(visible(raw))) return report(line, 'unknownSection', { name: plain(raw.replaceAll('=', '')), known: Object.keys(SECTIONS).join(', ') });
    if (section === undefined) {
      if (!isBlank(raw) && !outside) report(line, 'textOutsideSection');
      outside ||= !isBlank(raw);
      return;
    }
    // The last sign that a question lost its heading, whatever stands in the heading's place.
    if (section.kind === 'body' && /^[\s*_#>-]*answer\s*key[\s*_]*[:：]/i.test(visible(raw))) report(line, 'answerKeyInBody');
    if (section.kind === 'body' || section.kind === 'widgets') return void section.lines.push(raw);

    const known = FIELDS[section.kind];
    const label = labelOf(visible(raw));
    const name = known.find((f) => same(f, label ?? ''));
    const isQuestion = section.kind === 'exercise' || section.kind === 'examQuestion';
    if (isQuestion && WIDGET.test(visible(raw))) report(line, 'widgetPlace');
    const bilingual = known.find((f) => label !== undefined && same(f, `${label} (sv)`));
    if (name !== undefined || bilingual !== undefined) {
      field = { line, lines: [raw.slice(raw.indexOf(':') + 1)] };
      if (name === undefined) report(line, 'needsLanguage', { name: (bilingual ?? '').replace(' (sv)', '') });
      else if (section.fields.has(name)) report(line, 'duplicateField', { name });
      // There the line is more likely a sentence of the solution, and it would change how answers are graded.
      else if ((OPTIONAL.includes(name) || HINT_FIELDS.includes(name) || TYPICAL_FIELDS.includes(name)) && (section.fields.has('Solution (sv)') || section.fields.has('Solution (en)'))) report(line, 'afterSolution', { name });
      else section.fields.set(name, field);
    } else if (isQuestion && hintNumber(visible(raw)) !== undefined && !HINTS.includes(`Hint ${hintNumber(visible(raw))}`)) {
      report(line, 'hintNumber');
      field = { line, lines: [] };
    } else if (isQuestion && typicalNumber(visible(raw)) !== undefined && !TYPICAL.includes(`Typical error ${typicalNumber(visible(raw))}`)) {
      report(line, 'typicalNumber');
      field = { line, lines: [] };
    } else if (label !== undefined && (field === undefined || label.endsWith(')'))) {
      report(line, 'unknownField', { name: label });
      field = { line, lines: [] };
    // A random number may be called `unit`.
    } else if (isQuestion && almostField(visible(raw)) !== undefined && !(field !== undefined && field === section.fields.get(RANDOM) && readVariables(raw).errors.length === 0)) {
      const near = almostField(visible(raw)) ?? '';
      // Only an exercise has a level.
      if (near === DIFFICULTY && section.kind === 'examQuestion') report(line, 'unknownField', { name: near });
      else report(line, 'misspeltField', { name: near });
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
    // A digit stands where a student sees a number; KaTeX would read {{a^b^2}} as LaTeX.
    const filled = (s: string) => (isRandom(section) ? s.replace(/\{\{[^{}\n]*\}\}/g, '1') : s);
    checkMaths(renderMarkdown, filled(value), { line: text.line, lines: text.lines.map(filled) }, report);
    return value;
  }

  const both = (read: (name: string) => string | undefined, name: string): Names => ({ sv: read(`${name} (sv)`) ?? '', en: read(`${name} (en)`) ?? '' });

  function topics(required: boolean, max: number, name = 'Topics'): Names[] {
    const value = one(name, required) ?? '';
    const found = new Map<string, Names>();
    for (const topic of value.split(';').map(plain).filter((t) => t !== '')) {
      const [svName = '', enName = '', ...more] = topic.split(' / ').map(plain);
      if (svName === '' || enName === '' || more.length > 0) report(lineOf(name), 'topicName', { value: topic });
      else if (svName.length > 200 || enName.length > 200) report(lineOf(name), 'tooLong', { name: topic, max: 200 });
      found.set(topic, { sv: svName, en: enName });
    }
    if (value !== '' && found.size === 0) missing(name, required);
    if (found.size > max) report(lineOf(name), 'topicCount', { max });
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
export const GRADER_FUNCTIONS = ['sin', 'cos', 'tan', 'cot', 'arcsin', 'arccos', 'arctan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'exp', 'ln', 'log', 'lg', 'sqrt', 'abs', 'pi', 'e'];
const SUPERSCRIPT = /[²³]+(?!\s*(?:\^|\*\*))/g;
const TYPED: Record<string, string> = { π: ' pi ', '·': ' * ', '×': ' * ', '−': '-' };
const TOKEN = /\s*(?:(?:[0-9]+(?:\.[0-9]*|,[0-9]+(?![.,]?[0-9]))?(?:[eE][-+]?[0-9]+)?|\.[0-9]+)|([A-Za-z]+(?![A-Za-z0-9]))|(\*\*|[-+*/^(),]))/y;

/**
 * The first part of a symbolic key that the grader cannot read. It checks characters, names and brackets only: the
 * grader can still refuse a key such as `x+`.
 */
function unreadablePart(key: string): string | undefined {
  const text = key
    .replace(SUPERSCRIPT, (s) => `^${s.replaceAll('²', '2').replaceAll('³', '3')} `)
    .replace(/[π·×−]/g, (c) => TYPED[c] ?? c)
    .trim();
  const doubled = /\*\s+\*|\/\s*\//.exec(text)?.[0];
  if (doubled !== undefined) return doubled;
  // Per open bracket: how many commas can separate arguments there. Only log and ln take two: log(x, 2) has base 2.
  const commas = [0];
  let previous: string | undefined;
  for (TOKEN.lastIndex = 0; TOKEN.lastIndex < text.length; ) {
    const at = TOKEN.lastIndex;
    const token = TOKEN.exec(text);
    const [, name, sign] = token ?? [];
    if (sign === '(') commas.push(previous === 'log' || previous === 'ln' ? 1 : 0);
    if (sign === ')') commas.pop();
    if (sign === ',') commas.push((commas.pop() ?? 0) - 1);
    previous = name;
    const readable = token !== null && (commas.at(-1) ?? -1) >= 0 && (name === undefined || name.length === 1 || GRADER_FUNCTIONS.includes(name));
    if (!readable) return /^\s*([A-Za-z]+[0-9]*|.)/u.exec(text.slice(at))?.[1] ?? text;
  }
  return commas.length > 1 ? '(' : undefined;
}

/** The first number whose comma is not surely a decimal comma: `10,000`, `log(8,2)`, which the grader reads as base 2, and `lg(8,2)`. */
function unclearComma(key: string): string | undefined {
  const inLog = [false];
  for (const [token] of key.matchAll(/(?:(?:log|ln)\s*)?\(|\)|\d+(?:\.\d*|,\d+)?|\.\d+/g)) {
    if (token.endsWith('(')) inLog.push(token !== '(');
    else if (token === ')') inLog.pop();
    else if (token.includes(',') && (inLog.at(-1) || /^[1-9]\d{0,2},\d{3}$/.test(token))) return token;
  }
  return /lg\s*\(\s*(\d+,\d+)\s*\)/.exec(key)?.[1];
}

/**
 * The first part of a readable symbolic key that people and the grader can read differently: `e^2x` is e²·x, `1/2x` is
 * x/2 and `x^1/2` is x/2. A superscript or a bracket shows where the power ends, and so does the space in `x^2 y`, but not
 * in `e^2 x`, `2^3 x` or `e^k t`. `x^2/2` stays, as no one means x¹ by it, but `x^m/n` with a random `n` does not. `ln x` stays when nothing after the x can belong to the function too.
 */
function ambiguousPart(key: string, random: readonly string[] = []): string | undefined {
  const typed = [...key.matchAll(/\d+(?:\.\d*|,\d+(?![.,]?\d))?(?:e[-+]?\d+)?|\.\d+|[a-z]+|\*\*|[²³]+|\S/gi)];
  const t = typed.map(([token]) => TYPED[token]?.trim() ?? token);
  /** Tokens `from` up to `end`, as the author typed them. */
  const quote = (from: number, end: number) => key.slice(typed[from]?.index, typed[end]?.index).trim();
  const isCall = (i: number) => (t[i]?.length ?? 0) > 1 && GRADER_FUNCTIONS.includes(t[i] ?? '') && t[i] !== 'pi';
  const isNumber = (i: number) => /^[\d.]/.test(t[i] ?? '');
  const valueOf = (i: number) => Number(t[i]?.replace(',', '.'));
  const isPower = (i: number) => t[i] === '^' || t[i] === '**';
  const unsigned = (i: number) => (t[i] === '-' || t[i] === '+' ? i + 1 : i);
  const afterAtom = (i: number): number => {
    let at = isCall(i) ? i + 1 : i;
    if (t[at] !== '(') return at + 1;
    for (let depth = 1; depth > 0 && at < t.length; ) depth += t[++at] === '(' ? 1 : t[at] === ')' ? -1 : 0;
    return at + 1;
  };
  const spaceAfter = (i: number) => /\s/.test(key[(typed[i]?.index ?? 0) + (typed[i]?.[0].length ?? 0)] ?? '');
  for (let i = 0; i < t.length; i++) {
    const part = (end: number) => quote(Math.max(i - 1, 0), end);
    const oneArgument = !isCall(i + 1) && /^[a-z\d.]/i.test(t[i + 1] ?? '') && /^[-+),]?$/.test(t[i + 2] ?? '');
    if (isCall(i) && t[i + 1] !== '(' && !oneArgument) return quote(i, i + 2);
    if (t[i] === '/') {
      let end = afterAtom(unsigned(i + 1));
      while (isPower(end) || /^[²³]/.test(t[end] ?? '')) end = isPower(end) ? afterAtom(unsigned(end + 1)) : end + 1;
      if (/^[a-z\d.(]/i.test(t[end] ?? '')) return part(end + 1);
    }
    const from = unsigned(i + 1);
    if (isPower(i) && t[from] !== '(' && !isCall(from)) {
      const powerEnds = spaceAfter(from) && isNumber(from) && /^(?:\)|[a-df-zA-Z])$/.test(t[i - 1] ?? '');
      if (/^[a-z\d.]/i.test(t[from + 1] ?? '') && !powerEnds) return part(from + 2);
      const whole = from === i + 1 && valueOf(from) % valueOf(from + 2) === 0;
      const over = unsigned(from + 2);
      if (t[from + 1] === '/' && ((isNumber(from + 2) && !whole) || random.includes(t[over] ?? ''))) return part(over + 1);
    }
  }
  return undefined;
}

/** Why a symbolic key cannot be used, for the course import and the question form. */
export function symbolicKeyError(key: string): Pick<ImportError, 'key' | 'values'> | undefined {
  const unreadable = unreadablePart(key);
  if (unreadable !== undefined) return { key: 'symbolicKey', values: { part: unreadable, functions: GRADER_FUNCTIONS.join(', ') } };
  const spaced = /[\d.]+(?:,\d+)?\s+[\d.]+/.exec(key)?.[0];
  if (spaced !== undefined) return { key: 'spacedNumber', values: { part: spaced } };
  const comma = unclearComma(key);
  if (comma !== undefined) return { key: 'unclearComma', values: { part: comma } };
  return ambiguousKeyError(key);
}

/** The check for a key with random numbers: their names may have several letters, and the server refuses what it cannot read. */
export function ambiguousKeyError(key: string, variables: NonNullable<ImportQuestion['variables']> = []): Pick<ImportError, 'key' | 'values'> | undefined {
  const part = ambiguousPart(key, variables.map((v) => v.name));
  return part === undefined ? undefined : { key: 'ambiguousKey', values: { part } };
}

/** `antiderivative x`, `matrix` or `basis`, as a course file has it. What is wrong with another text, `ruleErrors` says. */
export function readRule(text: string): ImportQuestion['answerRule'] {
  const [kind = '', ...rest] = text.trim().split(/\s+/);
  if (kind === '') return undefined;
  return { kind: kind.toLowerCase() as 'matrix', ...(rest.length === 0 ? {} : { variable: rest.join(' ') }) };
}
/** Its key has cells, so it is not one formula. */
export const isGrid = (rule: { kind: string } | undefined): boolean => rule?.kind === 'matrix' || rule?.kind === 'basis';
/** A typical error as the contract has it: a number for a numeric question. `ruleErrors` refuses other text there. */
export const readTypical = (type: string | undefined, text: string): string | number => (type === 'numeric' && NUMBER.test(text) ? Number(text) : text);

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'", '&#39;': "'", '&amp;': '&' };
/** KaTeX marks a formula it cannot parse with a class, and an unknown command with its error colour. */
const MATHS_ERROR = /class="(?:katex-error|qm-math-error)"[^>]*>([^<]*)<|mathcolor="#cc0000"><mtext>(\\[^<]+)</g;

/** Reports each formula the renderer refused, at its line. `typed` turns a formula into the way the file spells it. */
function checkMaths(render: (markdown: string) => string, markdown: string, text: Text, report: Report, typed = (source: string) => source): void {
  const all = text.lines.join('\n');
  let from = 0;
  const found = (key: 'maths' | 'plainMaths', source: string, at: number) => {
    if (at !== -1) from = at + 1;
    report(text.line + all.slice(0, Math.max(at, 0)).split('\n').length - 1, key, { source: plain(source) });
  };
  for (const [, formula, command] of render(markdown).matchAll(MATHS_ERROR)) {
    const source = unescaped(formula ?? command ?? '');
    found('maths', source, all.indexOf(typed(source), from));
  }

  // Markdown turns `\$` into `$` and `\(` into `(`, so the escapes are marked before what students see is searched.
  const marked = markdown.replace(/\\([^])/g, (pair, next: string) => ({ $: ESCAPED_DOLLAR, '(': '\\\\(', ')': '\\\\)', '[': '\\\\[', ']': '\\\\]' })[next] ?? pair);
  from = 0;
  for (const line of seenAsText(render(marked)).split('\n')) {
    const left = /\$|\\(?:[a-z]+|[()[\]])/i.exec(line);
    if (!left) continue;
    const source = line.slice(left.index, left.index + 30).replaceAll(ESCAPED_DOLLAR, '\\$');
    // Emphasis or a later formula can cut the text short, so then the sign alone is searched.
    const whole = all.indexOf(typed(source.trim()), from);
    found('plainMaths', source, whole === -1 ? all.indexOf(typed(left[0]), from) : whole);
  }
}

const unescaped = (html: string) => html.replace(/&(?:lt|gt|quot|#x27|#39|amp);/g, (e) => ENTITIES[e] ?? e);
const ESCAPED_DOLLAR = '\uE000';

/** The text of rendered Markdown without its formulas and code. */
function seenAsText(html: string): string {
  let text = '';
  let depth = 0;
  for (const part of html.replace(/<code[^]*?<\/code>/g, '').split(/(<[^>]*>)/)) {
    if (depth > 0 ? part.startsWith('<span') : part.startsWith('<span class="katex')) depth += 1;
    else if (depth > 0 && part === '</span>') depth -= 1;
    else if (depth === 0) text += part.startsWith('<') ? '' : part;
  }
  return unescaped(text);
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
      checkMaths(renderMarkdown, markdown, source, report, (s) => JSON.stringify(s).slice(1, -1));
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
    checkMaths(renderMarkdown, text.lines.join('\n'), text, report);
    // Exactly what `splitBody` in @qmath/render replaces with a widget; any other placeholder stays in the text.
    const stray = renderMarkdown(text.lines.join('\n')).replace(/<p>\{\{widget:\d+\}\}<\/p>/g, '');
    text.lines.forEach((l, i) => {
      if (WIDGET.test(visible(l)) && (!/^\s*\{\{widget:\d+\}\}\s*$/.test(l) || stray.includes(l.trim()))) report(text.line + i, 'widgetPlace');
    });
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

/** Checking one such question can take the server 2 seconds, and an admin route has 25. */
const MAX_RANDOM = 10;
const isRandom = (section: Section) => section.fields.get(RANDOM)?.lines.some((l) => !isBlank(l)) === true;

function variablesOf(section: Section, report: Report): ImportQuestion['variables'] {
  const { line, lines } = section.fields.get(RANDOM) ?? { line: 0, lines: [] };
  const { variables, errors } = readVariables(lines.join('\n'));
  for (const e of errors) report(line + e.line - 1, 'randomLine', { value: e.text.slice(0, 60) });
  return variables;
}

function questionOf(section: Section, report: Report): ImportExercise {
  const { one, markdown, both, topics, lineOf } = reader(section, report);
  const typed = one('Type');
  const type = TYPES.find((t) => same(t, typed ?? ''));
  if (typed !== undefined && type === undefined) {
    if (same(typed, 'aiGraded')) report(lineOf('Type'), 'aiGraded');
    else report(lineOf('Type'), 'type', { value: typed });
  }
  const only = (name: string, ...allowed: (typeof TYPES)[number][]) => {
    if (type === undefined || allowed.includes(type)) return true;
    if (section.fields.get(name)?.lines.some((l) => !isBlank(l))) report(lineOf(name), 'notForType', { name, type });
    return false;
  };

  const base = {
    stem: both((name) => markdown(name), 'Question'),
    solution: both((name) => markdown(name, 20_000), 'Solution'),
    topics: topics(true, 20),
  };
  // Up to the last one with a text: a hint in between, or a language, cannot be left out.
  const written = HINTS.findLastIndex((name) => [`${name} (sv)`, `${name} (en)`].some((f) => section.fields.get(f)?.lines.some((l) => !isBlank(l))));
  const undrawn = (max: number, error: 'hintPlaceholder' | 'typicalPlaceholder') => (name: string) => {
    const text = markdown(name, max);
    if (text.includes('{{')) report(lineOf(name), error);
    return text;
  };
  const hints = HINTS.slice(0, written + 1).map((hint) => both(undrawn(2000, 'hintPlaceholder'), hint));
  // As for the hints: the answer and both languages, up to the last one with a text.
  const filled = TYPICAL.findLastIndex((name) => [name, `${name} (sv)`, `${name} (en)`].some((f) => section.fields.get(f)?.lines.some((l) => !isBlank(l))));
  const typicalErrors = TYPICAL.slice(0, filled + 1).map((name) => ({ answer: readTypical(type, one(name) ?? ''), feedback: both(undrawn(500, 'typicalPlaceholder'), name) }));
  const answerRule = readRule(one(RULE, false) ?? '');
  const typedLevel = one(DIFFICULTY, false);
  const difficulty = DIFFICULTY_LEVELS.find((l) => same(l, typedLevel ?? ''));
  if (typedLevel !== undefined && difficulty === undefined) report(lineOf(DIFFICULTY), 'difficulty', { value: typedLevel });
  const options = only('Options', 'mc') ? optionsOf(section, type === 'mc', report) : undefined;
  const tolerance = only('Tolerance', 'numeric') ? one('Tolerance', false) : undefined;
  const units = only('Units', 'numeric') ? one('Units', false, 32) : undefined;
  const random = isRandom(section);
  const variables = only(RANDOM, 'numeric', 'symbolic') && random ? variablesOf(section, report) : undefined;
  const value = one('Answer key') ?? '';
  const line = lineOf('Answer key');
  const allowed = tolerance === undefined ? undefined : numberOf(tolerance, 'Tolerance', lineOf('Tolerance'), report);
  if (allowed !== undefined && allowed < 0) report(lineOf('Tolerance'), 'notNegative', { name: 'Tolerance' });

  let answerKey: ImportExercise['answerKey'] = value;
  if (value !== '' && type === 'mc') {
    if (options && options.length > 0 && !options.includes(value)) report(line, 'mcKey', { value });
    answerKey = [value];
  } else if (value !== '' && type === 'tf') {
    if (!same(value, 'true') && !same(value, 'false')) report(line, 'tfKey', { value });
    answerKey = same(value, 'true');
  } else if (value !== '' && type === 'numeric' && !random) {
    answerKey = numberOf(value, 'Answer key', line, report);
  } else if (value !== '' && (type === 'symbolic' || type === 'numeric')) {
    if (value.length > 500) report(line, 'tooLong', { name: 'Answer key', max: 500 });
    // A key with cells is checked with its rule (answer-rules.ts).
    const error = random ? ambiguousKeyError(value, variables) : isGrid(answerRule) ? undefined : symbolicKeyError(value);
    if (error !== undefined) report(line, error.key, error.values);
  }
  return {
    type: type ?? 'mc',
    ...base,
    answerKey,
    ...(type === 'mc' && options ? { options } : {}),
    ...(allowed === undefined ? {} : { tolerance: allowed }),
    ...(units === undefined ? {} : { units }),
    ...(variables === undefined ? {} : { variables }),
    ...(hints.length === 0 ? {} : { hints }),
    ...(answerRule === undefined ? {} : { answerRule }),
    ...(typicalErrors.length === 0 ? {} : { typicalErrors }),
    ...(difficulty === undefined ? {} : { difficulty }),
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
    checkMaths(renderInline, option, { line, lines: [option] }, report);
    options.push(option);
  });
  if (required && (options.length < 2 || options.length > 10)) report(field?.line ?? section.line - 1, 'optionCount', { count: options.length });
  return options;
}

function topicsOf(sections: readonly Section[], report: Report): NonNullable<ImportFile['topics']> {
  const seen = new Set<string>();
  return sections.map((section) => {
    const { topics, lineOf } = reader(section, report);
    const [title = { sv: '', en: '' }, ...more] = topics(true, Infinity, 'Topic');
    if (more.length > 0) report(lineOf('Topic'), 'oneTopic');
    const name = `${title.sv} / ${title.en}`;
    if (title.sv !== '' && seen.has(name)) report(lineOf('Topic'), 'topicTwice', { name });
    seen.add(name);
    const buildsOn = topics(false, 10, 'Builds on');
    return { title, ...(section.fields.has('Builds on') ? { buildsOn } : {}) };
  });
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
  if (pass !== undefined && !(/^\d+(\.\d+)?$/.test(pass) && Number(pass) >= 1 && Number(pass) <= 100)) report(lineOf('Pass mark'), 'passMark', { value: pass });
  const names = topics(false, 50);
  return { title, durationSec: minutes * 60, questionCount, passRatio: Number(pass) / 100, ...(names.length > 0 ? { topics: names } : {}) };
}

/**
 * One import file as the import route's body, or every problem in it, in file order.
 * The route still has to check what needs the database or content's own rules: raw HTML and unsafe links
 * (`assertSafeContent`), the answer rule and the typical errors (`ruleErrors`), the lesson length (`lessonOverflow`), and names that already exist in the course.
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
  const topics = topicsOf(sections.filter((s) => s.kind === 'topic'), report);
  const exercises = questions('exercise');
  const examQuestions = questions('examQuestion');
  const tooMany = sections.filter((s) => (s.kind === 'exercise' || s.kind === 'examQuestion') && isRandom(s))[MAX_RANDOM];
  if (tooMany) report(tooMany.fields.get(RANDOM)?.line ?? tooMany.line, 'randomCount', { max: MAX_RANDOM });
  const file: ImportFile = {
    ...(topics.length > 0 ? { topics } : {}),
    ...(lesson ? { lesson: lessonOf(lesson, sections, report) } : {}),
    ...(exercises.length > 0 ? { exercises } : {}),
    ...(examQuestions.length > 0 ? { examQuestions } : {}),
    ...(exam ? { examTemplate: templateOf(exam, report) } : {}),
  };
  return errors.length === 0 ? { ok: true, file } : { ok: false, errors: errors.sort((a, b) => a.line - b.line) };
}
