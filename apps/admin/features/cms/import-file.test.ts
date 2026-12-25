import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GRADER_FUNCTIONS, importErrorText, parseImportFile, type ImportFile } from './import-file';

const repo = (path: string) => readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');
const sample = (name: string) => repo(`docs/operations/sample-course/${name}`);

function parsed(text: string): ImportFile {
  const result = parseImportFile(text);
  if (!result.ok) throw new Error(JSON.stringify(result.errors, null, 1));
  return result.file;
}
/** Each error as `line key value value`, which also proves that both languages fill every placeholder. */
function errors(text: string): string[] {
  const result = parseImportFile(text);
  if (result.ok) return [];
  for (const error of result.errors) for (const locale of ['sv', 'en'] as const) expect(importErrorText(locale, error)).not.toMatch(/\{(name|value|max|min|count|part|functions|source|index|detail|known|type)\}/);
  return result.errors.map(({ line, key }) => `${line} ${key}`);
}
const valuesOf = (text: string) => {
  const result = parseImportFile(text);
  return result.ok ? [] : result.errors.map((e) => e.values);
};

/** Line 1 is the heading, 2 Type, 3 Topics, 4-5 Question, then `fields`, then the solutions. */
const question = (type: string, ...fields: string[]) =>
  ['=== Exam question ===', `Type: ${type}`, 'Topics: Derivata / Derivatives', 'Question (sv): Fråga?', 'Question (en): Question?', ...fields, 'Solution (sv): Så här.', 'Solution (en): Like this.'].join('\n');
/** Line 1 Lesson, 2-3 Title, 4 Body (sv), 5 text, 6 Widgets (sv), then `widgets`, then the English body. */
const lesson = (body = 'Text', widgets = '') =>
  ['=== Lesson ===', 'Title (sv): Ett', 'Title (en): One', '=== Body (sv) ===', body, '=== Widgets (sv) ===', widgets, '=== Body (en) ===', 'Text'].join('\n');
const exam = (...fields: string[]) => ['=== Exam ===', 'Title (sv): Prov', 'Title (en): Exam', ...fields].join('\n');

describe('the sample course', () => {
  const DEFINITION = { sv: 'Derivatans definition', en: 'Definition of the derivative' };
  const RULES = { sv: 'Deriveringsregler', en: 'Differentiation rules' };
  const APPLICATIONS = { sv: 'Tillämpningar av derivata', en: 'Applications of derivatives' };
  const CHAPTER = { sv: 'Derivata', en: 'Derivatives' };
  const facts = (questions: ImportFile['exercises']) => questions?.map(({ stem: _stem, solution: _solution, ...rest }) => rest);

  it('lesson 1: titles, both bodies as typed, widgets and exercises', () => {
    const text = sample('lesson-1.txt');
    const file = parsed(text);
    expect(Object.keys(file)).toEqual(['lesson', 'exercises']);
    expect(file.lesson).toMatchObject({ title: { sv: '1.1 Derivatans definition', en: '1.1 Definition of the derivative' }, chapter: CHAPTER });
    for (const lang of ['sv', 'en'] as const) {
      const version = file.lesson?.versions[lang];
      expect(version?.body).toBe(text.split(`=== Body (${lang}) ===\n`)[1]?.split('\n\n=== Widgets')[0]);
      expect(version?.widgets).toEqual(JSON.parse(text.split(`=== Widgets (${lang}) ===\n`)[1]?.split('\n\n===')[0] ?? ''));
      expect(version?.widgets?.map((w) => w['type'])).toEqual(['graph', 'steps']);
    }
    expect(facts(file.exercises)).toEqual([
      {
        type: 'mc', topics: [DEFINITION], answerKey: [String.raw`$\lim_{h \to 0} \frac{(2+h)^3-8}{h}$`],
        options: [
          String.raw`$\lim_{h \to 0} \frac{(2+h)^3-2}{h}$`, String.raw`$\lim_{h \to 0} \frac{(2+h)^3-8}{h}$`,
          String.raw`$\lim_{h \to 2} \frac{(2+h)^3-8}{h}$`, String.raw`$\lim_{h \to 0} \frac{2+h^3-8}{h}$`,
        ],
      },
      { type: 'tf', topics: [DEFINITION], answerKey: false },
      { type: 'numeric', topics: [DEFINITION], answerKey: 0.236, tolerance: 0.01 },
      { type: 'symbolic', topics: [DEFINITION], answerKey: '2*x+3' },
    ]);
    expect(file.exercises?.[0]?.stem).toEqual({
      sv: "Låt $f(x) = x^3$. Vilket gränsvärde är lika med $f'(2)$?", en: "Let $f(x) = x^3$. Which limit is equal to $f'(2)$?",
    });
    expect(file.exercises?.[3]?.solution.en).toMatch(/^The difference quotient is .* = 2x\+3\$\.$/);
  });

  it('lesson 2: one widget per language, two topics and a unit', () => {
    const file = parsed(sample('lesson-2.txt'));
    expect(file.lesson).toMatchObject({ title: { sv: '1.2 Deriveringsregler', en: '1.2 Differentiation rules' }, chapter: CHAPTER });
    expect(file.lesson?.versions.sv.body).toContain('| $\\sin x$ | $\\cos x$ |\n| $\\cos x$ | $-\\sin x$ |\n\n## Räkneregler');
    expect(file.lesson?.versions.en.widgets).toHaveLength(1);
    expect(facts(file.exercises)).toEqual([
      { type: 'mc', topics: [RULES], answerKey: ['$2x\\cos(x^2)$'], options: ['$\\cos(x^2)$', '$\\cos(2x)$', '$2x\\cos(x^2)$', '$-2x\\cos(x^2)$'] },
      { type: 'tf', topics: [RULES], answerKey: true },
      { type: 'numeric', topics: [RULES, APPLICATIONS], answerKey: 14.7, tolerance: 0.06, units: 'm/s' },
      { type: 'symbolic', topics: [RULES], answerKey: '(1-x^2)/(x^2+1)^2' },
    ]);
  });

  it('the exam questions', () => {
    const file = parsed(sample('exam-questions.txt'));
    expect(Object.keys(file)).toEqual(['examQuestions']);
    expect(facts(file.examQuestions)).toEqual([
      { type: 'mc', topics: [APPLICATIONS], answerKey: ['$y = 3x-2$'], options: ['$y = 3x$', '$y = 3x-2$', '$y = 3x+1$', '$y = x$'] },
      { type: 'tf', topics: [APPLICATIONS], answerKey: true },
      { type: 'numeric', topics: [RULES], answerKey: 1.359, tolerance: 0.01 },
      { type: 'symbolic', topics: [RULES], answerKey: 'sin(x)+x*cos(x)' },
      { type: 'numeric', topics: [RULES, APPLICATIONS], answerKey: 9, units: 'm/s' },
    ]);
  });

  it('the exam', () => {
    expect(parsed(sample('exam.txt'))).toEqual({
      examTemplate: { title: { sv: 'Exempelkurs i derivata: prov', en: 'Sample course in derivatives: exam' }, durationSec: 1200, questionCount: 5, passRatio: 0.6 },
    });
  });

  it('reads the same with a byte order mark, CRLF, trailing spaces, extra blank lines and non-breaking spaces in names', () => {
    const text = sample('lesson-1.txt');
    const edited = text
      .replace(/^(=== .* ===)$/gm, '\n$1  \n')
      .replace(/^(Answer|Question|Solution|Title) /gm, '$1\u00a0')
      .replace(/^(Type|Topics|Answer\u00a0key|Title\u00a0.*?): (.*)$/gm, '$1 :\u00a0$2  ')
      .replace(/\n/g, '\r\n');
    expect(parsed(`\uFEFF${edited}`)).toEqual(parsed(text));
  });
});

describe('fields and sections', () => {
  it('body text keeps its spaces, inner blank lines and lines that look like fields', () => {
    const body = '  indented  \n\n\nType: not a field\nSolution (sv): not one either\n$$x$$  ';
    expect(parsed(lesson(`\n\n${body}\n\n`)).lesson?.versions.sv).toEqual({ body });
  });

  it('a value may start on the next line and a solution may span lines', () => {
    const file = parsed(question('numeric', 'answer KEY:', '', '2').replace('Så här.', 'Rad 1.\n\nNote: rad 2.'));
    expect(file.examQuestions?.[0]).toMatchObject({ answerKey: 2, solution: { sv: 'Rad 1.\n\nNote: rad 2.', en: 'Like this.' } });
  });

  it.each([
    ['an empty file', ' \n', ['1 emptyFile']],
    ['text before the first section', `Hej\nhej\n${question('tf', 'Answer key: true')}`, ['1 textOutsideSection']],
    ['an unknown section', '=== Exercise 1 ===', ['1 unknownSection']],
    ['a misspelt section inside a body', lesson('Text\n=== Exercsie ==='), ['6 unknownSection']],
    ['a second lesson', `${lesson()}\n${lesson()}`, ['10 duplicateSection', '13 duplicateSection', '15 duplicateSection', '17 duplicateSection']],
    ['a lesson without its English body', lesson().replace('\n=== Body (en) ===\nText', ''), ['1 missingSection']],
    ['an empty body', lesson(' '), ['1 missingSection']],
    ['an exercise without a lesson', question('tf', 'Answer key: true').replace('Exam question', 'Exercise'), ['1 needsLesson']],
    ['a missing language', question('tf', 'Answer key: true').replace('Question (en): Question?\n', ''), ['1 missingField']],
    ['a blank required field', question('tf', 'Answer key:'), ['6 missingField']],
    ['a chapter in one language', lesson().replace('=== Body (sv)', 'Chapter (sv): Ett\n=== Body (sv)'), ['1 missingField']],
    ['a field without its language', exam('Title: Prov', 'Minutes: 30', 'Questions: 5', 'Pass mark: 50'), ['4 needsLanguage']],
    ['an unknown field', question('numeric', 'Answer key: 2', 'Tolerence: 0.1'), ['7 unknownField']],
    ['an unknown bilingual field', question('tf', 'Answer key: true', 'Hint (sv): Nej'), ['7 unknownField']],
    ['a misspelt field in a solution', `${question('tf', 'Answer key: true')}\nSolutoin (en): x`, ['9 unknownField']],
    ['an unknown first field', '=== Exam ===\nName: x', ['1 missingField', '1 missingField', '1 missingField', '1 missingField', '1 missingField', '2 unknownField']],
    ['a duplicate field', `${question('tf', 'Answer key: true')}\nType: is a word in this solution`, ['9 duplicateField']],
    ['a second line in a one-line field', question('numeric', 'Answer key: 2', 'or 3'), ['7 unexpectedText']],
    ['a long title', lesson().replace('One', 'x'.repeat(201)), ['3 tooLong']],
  ])('%s', (_name, text, expected) => expect(errors(text)).toEqual(expected));

  it('reports every problem of a file, in file order', () => {
    const text = `${question('aiGraded', 'Answer key: x')}\n\n${question('numeric', 'Answer key: 2,5').replace(' / Derivatives', '')}`;
    expect(errors(text)).toEqual(['2 aiGraded', '12 topicName', '15 decimalComma']);
  });
});

describe('questions', () => {
  it.each([
    ['an unknown type', question('text', 'Answer key: x'), ['2 type']],
    ['an mc key that is not an option', question('mc', 'Options:', '$1$', '$2$', 'Answer key: $3$'), ['9 mcKey']],
    ['a JSON mc key', question('mc', 'Options:', '$1$', '$2$', 'Answer key: ["$1$"]'), ['9 mcKey']],
    ['one option', question('mc', 'Options:', '$1$', 'Answer key: $1$'), ['6 optionCount']],
    ['mc without options', question('mc', 'Answer key: $1$'), ['1 optionCount']],
    ['the same option twice', question('mc', 'Options:', 'A', 'B', 'A', 'Answer key: A'), ['9 optionTwice']],
    ['a long option', question('mc', 'Options:', 'A', 'x'.repeat(65), 'Answer key: A'), ['8 optionTooLong']],
    ['a tf key in Swedish', question('tf', 'Answer key: sant'), ['6 tfKey']],
    ['a numeric key with a comma', question('numeric', 'Answer key: 2,5', 'Tolerance: 0,1'), ['6 decimalComma', '7 decimalComma']],
    ['a fraction as a numeric key', question('numeric', 'Answer key: 1/3'), ['6 number']],
    ['a negative tolerance', question('numeric', 'Answer key: 1', 'Tolerance: -1'), ['7 notNegative']],
    ['a long unit', question('numeric', 'Answer key: 1', `Units: ${'m'.repeat(33)}`), ['7 tooLong']],
    ['fields of another type', question('symbolic', 'Options:', 'A', 'Answer key: x', 'Tolerance: 1', 'Units: m'), ['6 notForType', '9 notForType', '10 notForType']],
    ['a topic with a slash or without English', question('tf', 'Answer key: true').replace('Derivatives', 'A / B; C'), ['3 topicName', '3 topicName']],
    ['no topic', question('tf', 'Answer key: true').replace('Derivata / Derivatives', ' ; '), ['3 missingField']],
    ['21 topics', question('tf', 'Answer key: true').replace('Derivata / Derivatives', Array.from({ length: 21 }, (_, i) => `${i} / ${i}`).join(';')), ['3 topicCount']],
    ['broken maths on the third line of a solution', question('tf', 'Answer key: true').replace('Så här.', 'Först $x$.\n\nSedan $\\frac{1$ och $\\foo$.'), ['9 maths', '9 maths']],
    ['a link command in maths', question('tf', 'Answer key: true').replace('Fråga?', '$\\href{a}{b}$'), ['4 maths']],
  ])('%s', (_name, text, expected) => expect(errors(text)).toEqual(expected));

  it('names the formula', () => {
    expect(valuesOf(question('tf', 'Answer key: true').replace('Fråga?', '$a<b$ $a<\\frac{$'))).toEqual([{ source: 'a<\\frac{' }]);
  });

  it.each(['2*x+3', '2πr²', 'x·y×z−1', 'x²³', 'x²3', 'sin(x)^2', 'e^(-x)', '1.5e3x', 'log(x, 2)', 'x**2', 'C'])('symbolic key %s is readable', (key) => {
    expect(parsed(question('symbolic', `Answer key: ${key}`)).examQuestions?.[0]?.answerKey).toBe(key);
  });

  it.each([
    ['xy', 'xy'], ['x2', 'x2'], ['sin2', 'sin2'], ['sin^2(x)+lg(x)', 'lg'], ['x = 3', '='], ['0,5', ','], ['√2', '√'], ['\\frac{1}{2}', '\\'], ['|x|', '|'],
    ['2x)', ')'], ['(x+1', '('], ['2··3', '*  *'], ['x²^3', '²'], ['x⁴', '⁴'],
  ])('symbolic key %s is refused at %s', (key, part) => {
    expect(errors(question('symbolic', `Answer key: ${key}`))).toEqual(['6 symbolicKey']);
    expect(valuesOf(question('symbolic', `Answer key: ${key}`))[0]).toMatchObject({ part });
  });

  it('knows the functions of the grader', () => {
    const source = repo('services/grader/api/grade.py');
    const names = (block: RegExp) => [...(block.exec(source)?.[1] ?? '').matchAll(/"(\w+)"/g)].map(([, name]) => name);
    expect([...names(/^FUNCTIONS = \{.*?in \(([^)]*)\)/ms), ...names(/^FUNCTIONS \|= \{(.*?)\}/m)].sort()).toEqual([...GRADER_FUNCTIONS].sort());
  });
});

describe('widgets', () => {
  const GRAPH = '{ "type": "graph", "fn": "x^2" }';

  it.each([
    ['curly quotes', '[\n{ “type”: "graph" }\n]', ['8 curlyQuotes']],
    ['a curly closing quote', '[\n{ "type”: "graph" }\n]', ['8 curlyQuotes']],
    ['a missing comma, with curly quotes in a caption above', `[\n{ "type": "graph", "fn": "x", "caption": "“x”" }\n${GRAPH}\n]`, ['9 widgetsJson']],
    ['a trailing comma', `[\n${GRAPH},\n]`, ['9 widgetsJson']],
    ['an unclosed list', `[\n${GRAPH}`, ['8 widgetsJson']],
    ['one widget without a list', GRAPH, ['7 widgetsList']],
    ['a single backslash that JSON refuses', '[{ "type": "steps", "steps": [\n"$\\sin x$"] }]', ['8 backslash']],
    ['a single backslash that JSON would swallow', '[{ "type": "steps", "steps": [\n"$\\frac{1}{2}$",\n"$x \\neq 1$"] }]', ['8 backslash', '9 backslash']],
    ['an unknown name in the second formula', `[\n${GRAPH},\n{ "type": "graph",\n "fn": "2*y" }]`, ['9 widget']],
    ['broken maths in a step', '[{ "type": "steps",\n"steps": ["ok",\n"$\\\\frac{1$"] }]', ['9 maths']],
  ])('%s', (_name, widgets, expected) => expect(errors(lesson('Text', widgets))).toEqual(expected));

  it('a placeholder for a widget that is not there', () => {
    expect(errors(lesson('Text\n\n{{widget:0}}\n\n{{widget:1}}', `[${GRAPH}]`))).toEqual(['9 widgetMissing']);
  });

  it('keeps curly quotes, brackets and line breaks in a caption', () => {
    const widgets = '[{ "type": "steps", "steps": ["a } ] “b”\\nnext"], "caption": "{" }]';
    expect(parsed(lesson('Text', widgets)).lesson?.versions.sv.widgets).toEqual(JSON.parse(widgets));
  });
});

describe('the exam', () => {
  it('reads topics and a fractional pass mark', () => {
    expect(parsed(exam('Minutes: 240', 'Questions: 100', 'Pass mark: 62.5', 'Topics: Ett / One; Två / Two')).examTemplate).toMatchObject({
      durationSec: 14_400, questionCount: 100, passRatio: 0.625, topics: [{ sv: 'Ett', en: 'One' }, { sv: 'Två', en: 'Two' }],
    });
  });

  it.each([
    [['Minutes: 241', 'Questions: 0', 'Pass mark: 50 %'], ['4 range', '5 range', '6 passMark']],
    [['Minutes: 1.5', 'Questions: five', 'Pass mark: 0'], ['4 range', '5 range', '6 passMark']],
  ])('refuses %j', (fields, expected) => expect(errors(exam(...fields))).toEqual(expected));
});
