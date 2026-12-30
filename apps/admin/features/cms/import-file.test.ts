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
        type: 'mc', topics: [DEFINITION], difficulty: 'medium', answerKey: [String.raw`$\lim_{h \to 0} \frac{(2+h)^3-8}{h}$`],
        options: [
          String.raw`$\lim_{h \to 0} \frac{(2+h)^3-2}{h}$`, String.raw`$\lim_{h \to 0} \frac{(2+h)^3-8}{h}$`,
          String.raw`$\lim_{h \to 2} \frac{(2+h)^3-8}{h}$`, String.raw`$\lim_{h \to 0} \frac{2+h^3-8}{h}$`,
        ],
      },
      { type: 'tf', topics: [DEFINITION], difficulty: 'easy', answerKey: false },
      {
        type: 'numeric', topics: [DEFINITION], difficulty: 'medium', answerKey: 0.236, tolerance: 0.01,
        hints: [
          { sv: 'Sätt in $a = 4$ och $h = 1$. Vad är $a+h$?', en: 'Put in $a = 4$ and $h = 1$. What is $a+h$?' },
          { sv: 'Du behöver $f(5)$ och $f(4)$, alltså två kvadratrötter.', en: 'You need $f(5)$ and $f(4)$, which are two square roots.' },
        ],
      },
      { type: 'symbolic', topics: [DEFINITION], difficulty: 'hard', answerKey: '2*x+3' },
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
      { type: 'mc', topics: [RULES], difficulty: 'easy', answerKey: ['$2x\\cos(x^2)$'], options: ['$\\cos(x^2)$', '$\\cos(2x)$', '$2x\\cos(x^2)$', '$-2x\\cos(x^2)$'], typicalErrors: [expect.objectContaining({ answer: '$\\cos(x^2)$' }), expect.objectContaining({ answer: '$\\cos(2x)$' })] },
      { type: 'symbolic', topics: [RULES], difficulty: 'medium', answerKey: 'x^2+sin(x)+C', answerRule: { kind: 'antiderivative', variable: 'x' } },
      { type: 'numeric', topics: [RULES, APPLICATIONS], difficulty: 'medium', answerKey: 14.7, tolerance: 0.06, units: 'm/s' },
      { type: 'symbolic', topics: [RULES], difficulty: 'hard', answerKey: '(1-x^2)/(x^2+1)^2' },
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
      {
        type: 'numeric', topics: [RULES, APPLICATIONS], answerKey: '3*c^2-2*a*c+b', units: 'm/s',
        variables: [{ name: 'a', min: 2, max: 6, step: 1 }, { name: 'b', min: 2, max: 9, step: 1 }, { name: 'c', min: 2, max: 5, step: 1 }],
      },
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
    ['an unknown field', question('numeric', 'Answer key: 2', 'Tolerence: 0.1'), ['7 misspeltField']],
    ['an unknown bilingual field', question('tf', 'Answer key: true', 'Hint (sv): Nej'), ['7 unknownField']],
    ['a misspelt field in a solution', `${question('tf', 'Answer key: true')}\nSolutoin (en): x`, ['9 unknownField']],
    ['an unknown first field', '=== Exam ===\nName: x', ['1 missingField', '1 missingField', '1 missingField', '1 missingField', '1 missingField', '2 unknownField']],
    ['a duplicate field', `${question('tf', 'Answer key: true')}\nType: is a word in this solution`, ['9 duplicateField']],
    ['a second line in a one-line field', question('numeric', 'Answer key: 2', 'or 3'), ['7 unexpectedText']],
    ['a long title', lesson().replace('One', 'x'.repeat(201)), ['3 tooLong']],
  ])('%s', (_name, text, expected) => expect(errors(text)).toEqual(expected));

  it.each(['=== Exercise', '== Exercise ==', ' === Exercise ===', '=== Exercise ===.', '=== Exercise ===\u200b', '\u200b=== Exercise ===', '=== Widgets (en) ==', 'Exam question ===', '= body(SV) =', '=== Exam ===:'])(
    'the heading %j is reported in a body, in widgets and in a question, never kept as text',
    (heading) => {
      expect(errors(lesson(`Text\n${heading}`))).toEqual(['6 headingForm']);
      expect(errors(lesson('Text', `[]\n${heading}`))[0]).toBe('8 headingForm');
      expect(errors(`${question('tf', 'Answer key: true')}\n${heading}`)).toEqual(['9 headingForm']);
    },
  );
  it.each(['## Exercise', '--- Exercise ---', 'Exercise', ''])('a question under %j is not taken for lesson text', (heading) => {
    expect(errors(lesson(`Text\n${heading}\nType: tf\nAnswer key: true`))).toEqual(['8 answerKeyInBody']);
  });
  it.each(['  ANSWER KEY: 2', '**Answer key:** 2', 'Answer key : 2'])('%j is reported in a body', (line) => expect(errors(lesson(`Text\n${line}`))).toEqual(['6 answerKeyInBody']));
  it('the words alone may stand in a body, and an unknown section says what to do with a line of text', () => {
    expect(errors(lesson('The answer key: see below.\nAnswer keys are private.'))).toEqual([]);
    expect(importErrorText('en', { key: 'unknownSection', values: { name: 'a', known: 'b' } })).toMatch(/part of a text, reword it\.$/);
  });

  it('a misspelt heading with too few signs is reported, and equations are not', () => {
    expect(errors(lesson('Text\n== Exercsie 2 =='))).toEqual(['6 unknownSection']);
    expect(errors(lesson('$$\na\n= b\n$$\nThe lesson = a start\nText\n===='))).toEqual([]);
  });

  const solved = (...lines: string[]) => [question('numeric', 'Answer key: 2'), ...lines].join('\n');
  it.each(['Units: metres are used here.', 'Tolerance: 0.1', ' Tolerance: 0.1', 'Options:'])('%j after a solution is reported, not used for grading', (line) => {
    expect(errors(solved(line))).toEqual(['9 afterSolution']);
  });
  it.each(['Tolerence: 0.1', 'Tolerans: 0.1', 'Unit: m', 'unit = m', 'Tolerance = 0.01', 'Tolerance 0.01', '**Tolerance:** 0.1', 'Tolerance：0.1', 'Units (SI): m', 'Option:'])('%j is reported as a misspelt field', (line) => {
    expect(errors(solved(line))).toEqual(['9 misspeltField']);
    expect(errors(question('numeric', line, 'Answer key: 2'))).toEqual(['6 misspeltField']);
  });
  it.each(['Option A: wrong.', 'Option 1 is wrong.', 'Solution 2: another way.', 'Unity is 1.', 'Note: $x = 1$.', 'Tolerance. We allow it.', 'The unit = m'])('%j stays in the solution', (line) => {
    expect(parsed(solved(line)).examQuestions?.[0]?.solution.en).toBe(`Like this.\n${line}`);
  });
  it('an indented field is a field', () => {
    expect(parsed(question('numeric', '  Answer key: 2', '\tTolerance: 0.1')).examQuestions?.[0]).toMatchObject({ answerKey: 2, tolerance: 0.1 });
  });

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
    ['brackets that LaTeX reads and Markdown does not', question('tf', 'Answer key: true').replace('Så här.', 'Ok\n\\(x\\)\n\n\\[y\\]'), ['8 plainMaths', '10 plainMaths']],
    ['maths with a space inside the dollar signs', question('tf', 'Answer key: true').replace('Fråga?', 'Är $x$ eller $ y $?'), ['4 plainMaths']],
    ['a digit after the closing dollar sign', question('tf', 'Answer key: true').replace('Fråga?', '$x$2'), ['4 plainMaths']],
    ['a command outside maths', question('tf', 'Answer key: true').replace('Så här.', '**Ok** $x$\n\\frac{1}{2}'), ['8 plainMaths']],
    ['a loose dollar sign in an option', question('mc', 'Options:', '$1$', '$2', 'Answer key: $1$'), ['8 plainMaths']],
    ['a link command in maths', question('tf', 'Answer key: true').replace('Fråga?', '$\\href{a}{b}$'), ['4 maths']],
  ])('%s', (_name, text, expected) => expect(errors(text)).toEqual(expected));

  it('an escaped dollar sign, code and display maths are not reported', () => {
    const text = 'It costs \\$5 or \\$6. `$ x $` and `\\frac` $\\text{\\$}5$.\n\n    \\(code\\)\n\n$$\na \\\\[2pt]\nb\n$$\n\n| $a$ | b |\n|---|---|\n| $\\lvert x \\rvert$ | *c* |';
    expect(parsed(lesson(text)).lesson?.versions.sv.body).toBe(text);
    expect(errors(lesson('$x$\n\nCosts $5'))).toEqual(['7 plainMaths']);
    expect(errors(lesson('Text', '[{ "type": "steps", "steps": ["ok",\n"\\\\(x\\\\)"] }]'))).toEqual(['8 plainMaths']);
  });

  it.each([
    ['e^2x', 'e^2x'], ['e^-2x', 'e^-2x'], ['e**2x', 'e**2x'], ['3+1/2x', '1/2x'], ['1/2(x+1)', '1/2('], ['1/(x+1)(x+2)', '1/(x+1)('], ['1/x²y', '1/x²y'], ['1/2π', '1/2π'], ['1/2·x^1/2', 'x^1/2'], ['1/sin(x)x', '1/sin(x)x'],
    ['x^1/2', 'x^1/2'], ['x^-1/2', 'x^-1/2'], ['x^3/2', 'x^3/2'], ['e^x/2', 'e^x/2'], ['x^2y', 'x^2y'], ['x^ 2y', 'x^ 2y'], ['sin^2(x)', 'sin^'], ['sin 2x', 'sin 2'],
    ['1/2,5x', '1/2,5x'], ['1/x^2 y', '1/x^2 y'], ['x^2 /3', 'x^2 /3'], ['ln x^2', 'ln x'], ['ln x²', 'ln x'], ['ln x/2', 'ln x'], ['lg x*y', 'lg x'], ['ln x y', 'ln x'], ['sin x cos x', 'sin x'], ['ln ln x', 'ln ln'], ['exp(exp)', 'exp)'],
    ['e^x sin(x)', 'e^x sin'], ['e^2 x', 'e^2 x'], ['e^k t', 'e^k t'], ['e^-x y', 'e^-x y'], ['2^3 x', '2^3 x'], ['x^n y', 'x^n y'], ['π^2 x', 'π^2 x'], ['x^2,5/2', 'x^2,5/2'],
  ])('symbolic key %s is refused as ambiguous at %s', (key, part) => {
    expect(errors(question('symbolic', `Answer key: ${key}`))).toEqual(['6 ambiguousKey']);
    expect(valuesOf(question('symbolic', `Answer key: ${key}`))[0]).toEqual({ part });
  });

  it.each([['10 000', '10 000'], ['1 500x', '1 500'], ['x+10\u00a0000', '10 000'], ['10\u2009000', '10 000'], ['10\u202f000', '10 000'], ['2 .5', '2 .5'], ['2,5 3', '2,5 3'], ['x^2 3', '2 3']])('a space inside the number of the key %j is refused', (key, part) => {
    expect(errors(question('symbolic', `Answer key: ${key}`))).toEqual(['6 spacedNumber']);
    expect(valuesOf(question('symbolic', `Answer key: ${key}`))).toEqual([{ part }]);
  });

  it.each([['10,000*x', '10,000'], ['10,000', '10,000'], ['1,234x', '1,234'], ['(10,000x)', '10,000'], ['x+100,000', '100,000'], ['log(8,2)', '8,2'], ['ln (x+2,5)', '2,5'], ['log(x, 2,5)', '2,5'], ['lg(8,2)', '8,2'], ['2lg (2,5) + 1', '2,5']])('the unclear comma in the key %s is refused', (key, part) => {
    expect(errors(question('symbolic', `Answer key: ${key}`))).toEqual(['6 unclearComma']);
    expect(valuesOf(question('symbolic', `Answer key: ${key}`))).toEqual([{ part }]);
  });

  it('names the formula', () => {
    expect(valuesOf(question('tf', 'Answer key: true').replace('Fråga?', '$a<b$ $a<\\frac{$'))).toEqual([{ source: 'a<\\frac{' }]);
  });

  it.each(['2*x+3', '2πr²', 'x·y×z−1', 'x²³', 'x²3', 'sin(x)^2', 'e^(-x)', '1.5e3x', 'log(x, 2)', 'x**2', 'C', 'x^2/2 + C', 'x²y', 'x³/2', 'x^2(x+1)', '1/2*x', 'x/2+1', '(1-x^2)/(x^2+1)^2', 'e^(2x)', '1/(2x)', 'x^(1/2)', '2x/sin(x)', 'e^sin(x)', 'e^x/x', 'x/2-pi', 'x^2*e^x', '10000', '1500*x', '2 * 3',
    '2,5*x', 'x^2,5', 'log((2,5), 3)', 'ln x', 'ln 2,5', 'ln π', 'x ln x + 1', '(ln x)^2', '1/ln x', 'log(ln x, 2)', 'x^2 y', 'x^2 e^x', 'x^-2 y', '(x+1)^2 y', 'x^2 sin x', 'x^2,5/2,5', '0,125x', '12,5', '1234,567x', '1,2', 'ln x+1', 'sin(2,5)', 'lg(2,5+x)', 'log(x, 2.5)',
    'arcsin(x)', 'arccos(x)', 'arctan(x)', 'arctan x', 'cot(x)', 'lg(x)'])('symbolic key %s is readable', (key) => {
    expect(parsed(question('symbolic', `Answer key: ${key}`)).examQuestions?.[0]?.answerKey).toBe(key);
  });

  it.each([
    ['xy', 'xy'], ['x2', 'x2'], ['sin2', 'sin2'], ['sin(x)^2+sec(x)', 'sec'], ['arctanx', 'arctanx'], ['lg2', 'lg2'], ['x = 3', '='], ['1, 2', ','], ['1,234.5', ','], ['1,234,567', ','], ['log(x, 2, 5)', ','], ['lg(8, 2)', ','], ['1//2', '//'], ['√2', '√'], ['\\frac{1}{2}', '\\'], ['|x|', '|'],
    ['2x)', ')'], ['(x+1', '('], ['2··3', '*  *'], ['x²^3', '²'], ['x⁴', '⁴'],
  ])('symbolic key %s is refused at %s', (key, part) => {
    expect(errors(question('symbolic', `Answer key: ${key}`))).toEqual(['6 symbolicKey']);
    expect(valuesOf(question('symbolic', `Answer key: ${key}`))[0]).toMatchObject({ part });
  });

  it('knows the functions of the grader', () => {
    const source = repo('services/grader/api/grade.py');
    const names = [...source.matchAll(/^FUNCTIONS (?:= \{.*?in \(([^)]*)\)|\|= \{(.*?)\}$)/gms)].flatMap(([, a, b]) => [...(a ?? b ?? '').matchAll(/"(\w+)"/g)].map(([, name]) => name));
    expect(names.sort()).toEqual([...GRADER_FUNCTIONS].sort());
  });
});

describe('random numbers', () => {
  const A = { name: 'a', min: 2, max: 9, step: 1 };
  const random = (type: string, ...lines: string[]) => question(type, 'Random numbers:', ...lines, 'Answer key: 3*a').replace('Fråga?', 'Vad är $3 \\cdot {{a}}$?');

  it('reads several lines, with a key as text and names of several letters', () => {
    const text = question('numeric', 'random numbers: a = 2 to 9', '', 'unit = -5 to 5 step 0.5 not 0, 1', 'Answer key: a*unit', 'Tolerance: 0.1');
    expect(parsed(text).examQuestions?.[0]).toMatchObject({ answerKey: 'a*unit', tolerance: 0.1, variables: [A, { name: 'unit', min: -5, max: 5, step: 0.5, exclude: [0, 1] }] });
    expect(parsed(random('numeric', 'a = 2 to 9')).examQuestions?.[0]?.stem.sv).toBe('Vad är $3 \\cdot {{a}}$?');
    expect(parsed(question('numeric', 'Random numbers: a = 2 to 9', 'Answer key: 5')).examQuestions?.[0]?.answerKey).toBe('5');
    expect(parsed(question('symbolic', 'Random numbers: ab = 2 to 9', 'Answer key: ab*x')).examQuestions?.[0]?.answerKey).toBe('ab*x');
  });

  it('a file without the field, or with an empty one, has none', () => {
    for (const fields of [['Answer key: 2'], ['Random numbers:', '', 'Answer key: 2']]) {
      const [q] = parsed(question('numeric', ...fields)).examQuestions ?? [];
      expect(q?.answerKey).toBe(2);
      expect(q).not.toHaveProperty('variables');
    }
  });

  it.each([
    ['lines that cannot be read', random('numeric', 'a = 2 to 9', '', 'b = 2 till 9', 'c = −5 to 5'), ['9 randomLine', '10 randomLine']],
    ['a line on the field itself', question('numeric', 'Random numbers: 2 to 9', 'Answer key: a'), ['6 randomLine']],
    ['the field after a solution', `${question('numeric', 'Answer key: 2')}\nRandom numbers: a = 2 to 9`, ['9 afterSolution']],
    ['a misspelt field', question('numeric', 'Random number: a = 2 to 9', 'Answer key: 2'), ['6 misspeltField']],
    ['a multiple-choice question', question('mc', 'Options:', '$1$', '$2$', 'Random numbers: a = 2 to 9', 'Answer key: $1$'), ['9 notForType']],
    ['a true or false question', question('tf', 'Random numbers: a = 2 to 9', 'Answer key: true'), ['6 notForType']],
    ['a symbolic key that can be read in two ways', question('symbolic', 'Random numbers: a = 2 to 9', 'Answer key: a*x^1/2'), ['7 ambiguousKey']],
    ['a power over a random number', question('symbolic', 'Random numbers:', 'm = 2 to 9', 'n = 2 to 9', 'Answer key: a*x^m/n'), ['9 ambiguousKey']],
    ['a numeric key that can be read in two ways', question('numeric', 'Random numbers: speed = 2 to 9', 'Answer key: speed^1/2', 'Tolerance: 0.1'), ['7 ambiguousKey']],
    ['a decimal comma after "not"', random('numeric', 'a = 0 to 3 step 0.5 not 0,5'), ['7 randomLine']],
    ['broken maths after a number', random('numeric', 'a = 2 to 9').replace('Så här.', 'Ok ${{a}}$.\n\n$\\frac{{{a}}$'), ['11 maths']],
    ['a widget beside a number', random('numeric', 'a = 2 to 9').replace('Question?', '{{a}} {{widget:0}}'), ['5 widgetPlace']],
  ])('%s', (_name, text, expected) => expect(errors(text)).toEqual(expected));

  it('leaves the expressions in the texts to the server', () => {
    const maths = '$\\frac{{{a^b^2}}}{2}$, $x^{{a*b}}$, $\\sqrt{{a}}$ och {{a^2^2}}';
    expect(errors(random('numeric', 'a = 2 to 9').replace('Så här.', maths))).toEqual([]);
  });

  it('takes 10 such questions in a file, and names the eleventh', () => {
    const file = (n: number) => [...Array.from({ length: n }, () => random('numeric', 'a = 2 to 9')), question('tf', 'Answer key: true')].join('\n');
    expect(parsed(file(10)).examQuestions).toHaveLength(11);
    expect(errors(file(11))).toEqual(['106 randomCount']);
    // Exercises count too.
    const exercise = random('numeric', 'a = 2 to 9').replace('Exam question', 'Exercise');
    expect(parsed(`${lesson()}\n${exercise}\n${file(9)}`).exercises?.[0]?.variables).toEqual([{ name: 'a', min: 2, max: 9, step: 1 }]);
    expect(errors(`${lesson()}\n${exercise}\n${file(10)}`)).toEqual([expect.stringMatching(/ randomCount$/)]);
    for (const key of ['x^2/2', '(x^m)/n', 'x^(m/n)', 'm*x/n', 'x^m/2']) expect(errors(question('symbolic', 'Random numbers:', 'm = 2 to 9', 'n = 2 to 9', `Answer key: ${key}`)), key).toEqual(key === 'x^m/2' ? ['9 ambiguousKey'] : []);
  });
});

describe('hints', () => {
  const KEY = 'Answer key: 2';
  const hint = (n: number, sv = 'Tips', en = 'Tip') => [`Hint ${n} (sv): ${sv}`, `Hint ${n} (en): ${en}`];

  it('reads up to three, over several lines, also with random numbers, and none when they are empty', () => {
    const hints = (...fields: string[]) => parsed(question('numeric', ...fields)).examQuestions?.[0]?.hints;
    expect(hints(KEY, ...hint(1, 'Ett\n\nHint: $x^{{2}$'.replace('{{', '{')), ...hint(2), ...hint(3))).toEqual([{ sv: 'Ett\n\nHint: $x^{2}$', en: 'Tip' }, { sv: 'Tips', en: 'Tip' }, { sv: 'Tips', en: 'Tip' }]);
    expect(hints('Random numbers: a = 2 to 9', 'Answer key: a', ...hint(1))).toHaveLength(1);
    expect(hints(KEY, 'Hint 1 (sv):', 'Hint 1 (en): ')).toBeUndefined();
    expect(hints(KEY)).toBeUndefined();
  });

  it.each([
    ['one language', [KEY, 'Hint 1 (sv): Tips'], ['1 missingField']],
    ['the first one left out', [KEY, ...hint(2)], ['1 missingField', '1 missingField']],
    ['a fourth', [KEY, ...hint(4)], ['7 hintNumber', '8 hintNumber']],
    ['a fourth without a language', [KEY, 'Hint 4: Tips'], ['7 hintNumber']],
    ['a tenth', [KEY, ...hint(10)], ['7 hintNumber', '8 hintNumber']],
    ['no language', [KEY, 'Hint 1: Tips'], ['7 needsLanguage']],
    ['bold', [KEY, '**Hint 1 (sv):** Tips'], ['7 misspeltField']],
    ['no colon', [KEY, 'Hint 1 (sv) Tips'], ['7 misspeltField']],
    ['a random number', [KEY, ...hint(1, 'Tips', 'Take {{a}}')], ['8 hintPlaceholder']],
    ['broken maths', [KEY, ...hint(1, '$\\frac{1$')], ['7 maths']],
    ['too long', [KEY, ...hint(1, 'x'.repeat(2001))], ['7 tooLong']],
  ])('refuses %s', (_what, fields, expected) => {
    expect(errors(question('numeric', ...fields))).toEqual(expected);
  });

  it('refuses one after a solution, and leaves a solution that says "Hint:" alone', () => {
    expect(errors(`${question('numeric', KEY)}\nHint 1 (sv): Tips`)).toEqual(['9 afterSolution']);
    expect(errors(`${question('numeric', KEY)}\nHint: look at the sign.`)).toEqual([]);
  });
});

describe('answer rule and typical errors', () => {
  const KEY = 'Answer key: 2';
  const typical = (n: number, answer = '3', sv = 'Se', en = 'See') => [`Typical error ${n}: ${answer}`, `Typical error ${n} (sv): ${sv}`, `Typical error ${n} (en): ${en}`];
  const read = (type: string, ...fields: string[]) => parsed(question(type, ...fields)).examQuestions?.[0];

  it('reads each rule, with a key in cells', () => {
    expect(read('symbolic', 'Answer rule: antiderivative x', 'Answer key: x^2 + C')).toMatchObject({ answerRule: { kind: 'antiderivative', variable: 'x' }, answerKey: 'x^2 + C' });
    expect(read('symbolic', 'Answer key: 1;2|3;4', 'answer rule: Matrix')).toMatchObject({ answerRule: { kind: 'matrix' }, answerKey: '1;2|3;4' });
    expect(read('symbolic', 'Answer rule: basis', 'Answer key: 1|2')).toMatchObject({ answerRule: { kind: 'basis' } });
    expect(read('symbolic', 'Answer rule:', 'Answer key: x')).not.toHaveProperty('answerRule');
  });

  it('reads up to five typical errors, a number as a number, and none when they are empty', () => {
    expect(read('numeric', KEY, ...typical(1, '-2.5', 'Rad 1\n\n$x$'))?.typicalErrors).toEqual([{ answer: -2.5, feedback: { sv: 'Rad 1\n\n$x$', en: 'See' } }]);
    expect(read('symbolic', 'Answer key: x', ...[1, 2, 3, 4, 5].flatMap((n) => typical(n)))?.typicalErrors?.map((e) => e.answer)).toEqual(['3', '3', '3', '3', '3']);
    expect(read('numeric', KEY, 'Typical error 1:', 'Typical error 1 (sv):')).not.toHaveProperty('typicalErrors');
  });

  it.each([
    ['one language', [KEY, ...typical(1).slice(0, 2)], ['1 missingField']],
    ['no wrong answer', [KEY, ...typical(1).slice(1)], ['1 missingField']],
    ['a sixth', [KEY, ...typical(6)], ['7 typicalNumber', '8 typicalNumber', '9 typicalNumber']],
    ['bold', [KEY, '**Typical error 1:** 3'], ['7 misspeltField']],
    ['a random number in a text', [KEY, ...typical(1, '3', 'Se', 'Not ${{a}}$')], ['9 typicalPlaceholder']],
    ['broken maths', [KEY, ...typical(1, '3', '$\\frac{1$')], ['8 maths']],
    ['a text that is too long', [KEY, ...typical(1, '3', 'x'.repeat(501))], ['8 tooLong']],
  ])('refuses %s', (_what, fields, expected) => {
    expect(errors(question('numeric', ...fields))).toEqual(expected);
  });

  it('refuses one after a solution, and leaves a solution that says "Typical error:" alone', () => {
    expect(errors(`${question('numeric', KEY)}\nTypical error 1: 3`)).toEqual(['9 afterSolution']);
    expect(errors(`${question('numeric', KEY)}\nTypical error: a lost sign.`)).toEqual([]);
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

  it.each(['See {{widget:0}} here', '{{Widget:0}}', '{{widget 0}}', '{{ widget:0 }}', '{{widget:0}', '{{widget:0}}.', 'Text\n{{widget:0}}', '    {{widget:0}}'])('the placeholder %j, which would show as text, is reported', (line) => {
    expect(errors(lesson(`Text\n\n${line}`, `[${GRAPH}]`))).toEqual([`${line.includes('\n') ? 8 : 7} widgetPlace`]);
  });
  it('a placeholder is accepted alone in its paragraph, also under a heading, and never in a question', () => {
    expect(errors(lesson('## Graph\n{{widget:0}}  \n\nText', `[${GRAPH}]`))).toEqual([]);
    expect(errors(question('tf', 'Answer key: true').replace('Fråga?', 'Se {{widget:0}}'))).toEqual(['4 widgetPlace']);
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
    [['Minutes: 30', 'Questions: 5', 'Pass mark: 0.5'], ['6 passMark']],
    [['Minutes: 1.5', 'Questions: five', 'Pass mark: 0'], ['4 range', '5 range', '6 passMark']],
  ])('refuses %j', (fields, expected) => expect(errors(exam(...fields))).toEqual(expected));
});

describe('the Topic section', () => {
  const A = { sv: 'Gränsvärden', en: 'Limits' };
  const B = { sv: 'Kontinuitet', en: 'Continuity' };
  const names = (...topics: { sv: string; en: string }[]) => topics.map((t) => `${t.sv} / ${t.en}`).join('; ');
  const topic = (...lines: string[]) => ['=== Topic ===', ...lines, ''].join('\n');

  it('needs no lesson, may repeat, and tells an empty Builds on from a missing one', () => {
    const text = [topic(`Topic: ${names(A)}`, 'Builds on:'), topic(`topic : ${names(B)}`, `Builds on: ${names(A)}; `), topic('Topic: C / C')].join('\n');
    expect(parsed(text)).toEqual({ topics: [{ title: A, buildsOn: [] }, { title: B, buildsOn: [A] }, { title: { sv: 'C', en: 'C' } }] });
  });

  it.each<[string, string, string[]]>([
    ['two topics in one field', topic(`Topic: ${names(A, B)}`), ['2 oneTopic']],
    ['no topic', topic(`Builds on: ${names(A)}`), ['1 missingField']],
    ['a name in one language', topic('Topic: Limits', 'Builds on: Kontinuitet'), ['2 topicName', '3 topicName']],
    ['the same topic twice', `${topic(`Topic: ${names(A)}`)}\n${topic(`Topic: ${names(A)}`)}`, ['5 topicTwice']],
    ['11 earlier topics', topic('Topic: X / X', `Builds on: ${names(...Array.from({ length: 11 }, (_, i) => ({ sv: `${i}`, en: `${i}` })))}`), ['3 topicCount']],
    ['a misspelt field', topic(`Topic: ${names(A)}`, `Build on: ${names(B)}`), ['3 unknownField']],
    ['a misspelt heading', topic(`Topic: ${names(A)}`).replace('=== Topic ===', '== Topic =='), ['1 headingForm']],
  ])('reports %s at its line', (_, text, expected) => {
    expect(errors(text).slice(0, expected.length)).toEqual(expected);
  });
});

describe('difficulty (LRN-57)', () => {
  const exercise = (...fields: string[]) => `${lesson()}\n${question('numeric', 'Answer key: 2', ...fields).replace('Exam question', 'Exercise')}`;
  const level = (...fields: string[]) => parsed(exercise(...fields)).exercises?.[0]?.difficulty;

  it('is read for an exercise in any case, and absent when left out or empty', () => {
    expect(level('Difficulty: hard')).toBe('hard');
    expect(level('difficulty: Easy')).toBe('easy');
    expect(level()).toBeUndefined();
    expect(level('Difficulty:')).toBeUndefined();
  });

  it('refuses another word, a second line and a place after the solution; an exam question has none', () => {
    expect(errors(exercise('Difficulty: extreme'))).toEqual(['16 difficulty']);
    expect(errors(exercise('Difficulty: easy', 'Difficulty: hard'))).toEqual(['17 duplicateField']);
    expect(errors(`${exercise()}\nDifficulty: easy`)).toEqual(['18 afterSolution']);
    expect(errors(question('numeric', 'Answer key: 2', 'Difficulty: easy'))).toEqual(['7 unknownField']);
  });
});
