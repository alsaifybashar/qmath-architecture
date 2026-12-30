import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { planImport, refusalProblems, topicCycle, type ChosenFile, type CourseNames } from './import-plan';

let language = 'en';
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': language }) }));
const { cmsMessages } = await import('./messages');
const m = await cmsMessages();
language = 'sv';
const sv = await cmsMessages();

const sample = (name: string): ChosenFile => ({ name, text: readFileSync(new URL(`../../../../docs/operations/sample-course/${name}`, import.meta.url), 'utf8') });
const empty: CourseNames = { chapters: [], topics: [], lessons: [] };
const chapter = { sv: 'Derivata', en: 'Derivatives' };
const LESSON1 = sample('lesson-1.txt');

describe('planImport', () => {
  it('lists the new chapter and topics once, at the first file that needs them', () => {
    const [one, two, exam] = planImport([LESSON1, sample('lesson-2.txt'), sample('exam.txt')], empty, m);
    expect(one).toMatchObject({ problems: [], newChapter: chapter });
    expect(one?.newTopics.length).toBeGreaterThan(0);
    expect(two?.problems).toEqual([]);
    expect(two).not.toHaveProperty('newChapter');
    const known = one?.newTopics.map((t) => t.sv);
    expect(two?.newTopics.some((t) => known?.includes(t.sv))).toBe(false);
    expect(exam).toMatchObject({ problems: [], newTopics: [] });
  });

  it('names the line of a half-matching chapter and of a lesson that exists, and lets no other file build on it', () => {
    const course = { ...empty, chapters: [{ sv: 'Derivata', en: 'Calculus' }], lessons: [{ sv: 'Annan', en: '1.1 Definition of the derivative' }] };
    const [one, two] = planImport([LESSON1, sample('lesson-2.txt')], course, m);
    expect(one?.problems).toEqual([
      { line: 2, text: 'Already in the course: 1.1 Derivatans definition / 1.1 Definition of the derivative' },
      { line: 4, text: `Derivata / Derivatives: ${m.imports.halfMatch} Derivata / Calculus.` },
    ]);
    expect(two?.problems).toHaveLength(1);
  });

  it('takes swapped languages for a mistake, not for a new name', () => {
    const [one] = planImport([LESSON1], { ...empty, chapters: [{ sv: 'Derivatives', en: 'Derivata' }] }, m);
    expect(one?.problems).toEqual([{ line: 4, text: `Derivata / Derivatives: ${m.imports.halfMatch} Derivatives / Derivata.` }]);
    expect(one).not.toHaveProperty('newChapter');
  });

  it('keeps a file that was too big to read in its place, as an error', () => {
    expect(planImport([{ name: 'a', text: '', tooBig: true }], empty, m)).toEqual([{ name: 'a', problems: [{ text: m.imports.tooBig }], newTopics: [] }]);
  });

  it('gives the parser errors in the reader’s language, and stops at text that is not UTF-8', () => {
    expect(planImport([{ name: 'a', text: '' }], empty, sv)[0]?.problems).toEqual([{ line: 1, text: 'Filen är tom. Kopiera en fil från exempelkursen och fyll i den.' }]);
    expect(planImport([{ name: 'a', text: '=== Lesson ===\nTitle (sv): Gr\uFFFDnsv\uFFFDrden' }], empty, m)[0]?.problems).toEqual([{ line: 2, text: m.imports.encoding }]);
  });
});

describe('answer rules and typical errors', () => {
  const plan = (type: string, fields: string[], messages = m) => {
    const text = ['=== Exam question ===', `Type: ${type}`, 'Topics: Aa / Ae', 'Question (sv): Vad?', 'Question (en): What?', ...fields, 'Solution (sv): Så.', 'Solution (en): So.'].join('\n');
    const [planned] = planImport([{ name: 'a', text }], empty, messages);
    return { problems: planned?.problems, warnings: planned?.warnings };
  };
  const typical = (n: number, answer: string) => [`Typical error ${n}: ${answer}`, `Typical error ${n} (sv): Se`, `Typical error ${n} (en): See`];

  it.each<[string, string, string[], number, string, RegExp]>([
    ['a rule on another type', 'numeric', ['Answer rule: matrix', 'Answer key: 2'], 6, 'Answer rule', /^Only a symbolic question/],
    ['an unknown rule', 'symbolic', ['Answer rule: antiderivative', 'Answer key: x'], 6, 'Answer rule', /"antiderivative x"/],
    ['a variable that the key has not', 'symbolic', ['Answer rule: antiderivative t', 'Answer key: x'], 6, 'Answer rule', /^There is no t in the answer key/],
    ['uneven rows', 'symbolic', ['Answer rule: matrix', 'Answer key: 1;2|3'], 7, 'Answer key', /as many cells in every row/],
    ['a cell the grader cannot read', 'symbolic', ['Answer rule: matrix', 'Answer key: xy|3'], 7, 'Answer key', /xy/],
    ['a basis with a letter', 'symbolic', ['Answer rule: basis', 'Answer key: a|3'], 7, 'Answer key', /"a" cannot be read/],
    ['a matrix with random numbers', 'symbolic', ['Random numbers: a = 2 to 9', 'Answer rule: matrix', 'Answer key: a|3'], 7, 'Answer rule', /random numbers/],
    ['a typical error written as the key', 'symbolic', ['Answer key: x + 1', ...typical(1, 'x'), ...typical(2, 'x+1')], 10, 'Typical error 2', /^This is the answer key/],
    ['a typical error the grader cannot read', 'symbolic', ['Answer key: x', ...typical(1, 'log(8,2)')], 7, 'Typical error 1', /./],
    ['a typical error that is no option', 'mc', ['Options:', 'A', 'B', 'Answer key: A', ...typical(1, 'C')], 10, 'Typical error 1', /"C" is not one of the options/],
    ['a typical error with a unit', 'numeric', ['Answer key: 2', ...typical(1, '3 m')], 7, 'Typical error 1', /not "3 m"/],
    ['typical errors with random numbers', 'numeric', ['Random numbers: a = 2 to 9', 'Answer key: a', ...typical(1, '3')], 8, 'Typical error', /random numbers/],
  ])('refuses %s, with the line and what to write', (_what, type, fields, line, where, text) => {
    expect(plan(type, fields).problems).toEqual([{ line, where: `Exam question 1, ${where}`, text: expect.stringMatching(text) as string }]);
  });

  it('says it in Swedish too, and accepts what is right', () => {
    expect(plan('symbolic', ['Answer rule: matrix', 'Answer key: 1;2|3'], sv).problems?.[0]?.text).toMatch(/^Skriv en matris som 1;2\|3;4/);
    expect(plan('symbolic', ['Answer rule: basis', 'Answer key: 1;0|0;1/2', ...typical(1, '1|0')])).toEqual({ problems: [], warnings: undefined });
  });

  it('does not call an unreadable typical error an answer key', () => {
    for (const [messages, about] of [[m, /^The grader .*"/], [sv, /^Rättaren .*"/]] as const) {
      for (const wrong of ['xy', '1/2x']) {
        const text = plan('symbolic', ['Answer key: x', ...typical(1, wrong)], messages).problems?.[0]?.text;
        expect(text).toMatch(about);
        expect(text).not.toMatch(/answer key|facit/i);
      }
    }
  });

  it('warns about a constant without a rule, and imports the file', () => {
    expect(plan('symbolic', ['Answer key: x^2 + C'])).toEqual({ problems: [], warnings: [{ line: 6, where: 'Exam question 1, Answer key', text: m.imports.lacksRule }] });
    expect(plan('symbolic', ['Answer rule: antiderivative x', 'Answer key: x^2 + C']).warnings).toBeUndefined();
  });
});

describe('links between topics', () => {
  const [A, B, C] = [{ sv: 'Aa', en: 'Ae' }, { sv: 'Ba', en: 'Be' }, { sv: 'Ca', en: 'Ce' }];
  const topic = (title: typeof A, ...buildsOn: (typeof A)[]) => `=== Topic ===\nTopic: ${title.sv} / ${title.en}\nBuilds on: ${buildsOn.map((t) => `${t.sv} / ${t.en}`).join('; ')}\n`;
  const file = (name: string, ...topics: string[]): ChosenFile => ({ name, text: topics.join('\n') });
  const problems = (files: ChosenFile[], course = empty, messages = m) => planImport(files, course, messages).map((p) => p.problems);
  const cycle = (...names: (typeof A)[]) => `${m.imports.cycle} ${names.map((t) => `${t.sv} / ${t.en}`).join(' builds on ')}.`;

  it('takes a file with only topics, marks the new ones, and takes the same list again', () => {
    const list = file('topics.txt', topic(A), topic(B, A));
    const [plan] = planImport([list], { ...empty, topics: [A] }, m);
    expect(plan).toMatchObject({ problems: [], newTopics: [B], file: { topics: [{ title: A, buildsOn: [] }, { title: B, buildsOn: [A] }] } });
    expect(planImport([list, { ...list, name: 'again.txt' }], { ...empty, topics: [A, { ...B, buildsOn: [A] }] }, m)).toMatchObject([{ problems: [], newTopics: [] }, { problems: [], newTopics: [] }]);
  });

  it('names the line of a topic that is only half right', () => {
    expect(problems([file('a', topic(B, { sv: 'Aa', en: 'Wrong' }))], { ...empty, topics: [A] })).toEqual([[{ line: 3, text: `Aa / Wrong: ${m.imports.halfMatch} Aa / Ae.` }]]);
  });

  it('names the line of the misspelt name, not an earlier one that starts the same', () => {
    const [right, wrong] = [{ sv: 'Aa', en: 'Aes' }, { sv: 'Aa', en: 'Ae' }];
    expect(problems([file('a', topic(right), topic(B, C, wrong))])[0]).toEqual([{ line: 7, text: `Aa / Ae: ${m.imports.halfMatch} Aa / Aes.` }]);
  });

  it('reports a cycle inside a file, across files and with the course, at its line', () => {
    expect(problems([file('a', topic(A, B), topic(B, A))])).toEqual([[
      { line: 3, where: 'Topic 1, Builds on', text: cycle(A, B, A) },
      { line: 7, where: 'Topic 2, Builds on', text: cycle(B, A, B) },
    ]]);
    expect(problems([file('a', topic(A, A))])).toEqual([[{ line: 3, where: 'Topic 1, Builds on', text: cycle(A, A) }]]);
    expect(problems([file('a', topic(A, B)), file('b', topic(B, C)), file('c', topic(C, A))])).toEqual([[], [], [{ line: 3, where: 'Topic 1, Builds on', text: cycle(C, A, B, C) }]]);
    expect(problems([file('a', topic(A, B))], { ...empty, topics: [A, { ...B, buildsOn: [A] }] })).toEqual([[expect.objectContaining({ line: 3, text: cycle(A, B, A) })]]);
    expect(problems([file('a', topic(A, A))], empty, sv)[0]?.[0]?.text).toBe('Ett ämne kan inte bygga på sig självt, inte heller genom andra: Aa / Ae bygger på Aa / Ae.');
  });

  it('counts the links that a file replaces, removes or leaves as they are', () => {
    const course = { ...empty, topics: [A, { ...B, buildsOn: [A] }] };
    expect(problems([file('a', topic(B), topic(A, B))], course)).toEqual([[]]);
    expect(problems([file('a', topic(B)), file('b', topic(A, B))], course)).toEqual([[], []]);
    expect(problems([file('a', '=== Topic ===\nTopic: Ba / Be\n', topic(A, B))], course)[0]).toHaveLength(1);
  });

  it('finds the same cycles as content (content/admin, topicCycle)', () => {
    const links = new Map([['A', ['X', 'B', 'C']], ['B', ['C']], ['C', ['A']], ['X', ['Y']], ['Y', ['X']], ['D', ['X', 'A']]]);
    expect(['A', 'B', 'D', 'unknown'].map((t) => topicCycle(links, t))).toEqual([['A', 'C', 'A'], ['B', 'C', 'A', 'B'], undefined, undefined]);
  });

  it('shows a refusal of the route at the section it is about', () => {
    const { text } = file('a', topic(A), topic(B, A));
    const errors = [{ path: 'topics.1.buildsOn', message: 'Cycle' }, { path: 'topics.1.title', message: 'Twice' }, { path: 'topics.1.buildsOn.0', message: 'Half' }, { path: 'topics', message: 'Too many' }];
    expect(refusalProblems(text, { error: 'VALIDATION_FAILED', errors }, m)).toEqual([
      { line: 7, where: 'Topic 2, Builds on', text: 'Refused.', reason: 'Cycle' },
      { line: 6, where: 'Topic 2, Topic', text: 'Refused.', reason: 'Twice' },
      { line: 7, where: 'Topic 2, Builds on', text: 'Refused.', reason: 'Half' },
      { where: 'topics', text: 'Refused.', reason: 'Too many' },
    ]);
  });
});

describe('refusalProblems', () => {
  const lines = LESSON1.text.split('\n');
  const nth = (start: string, n: number) => lines.flatMap((l, i) => (l.startsWith(start) ? [i + 1] : []))[n];

  it('finds the line of what the route refused', () => {
    const errors = [{ path: 'exercises.1.solution.en', message: 'Raw HTML' }, { path: 'lesson.versions.sv.widgets[0].caption', message: 'No' }, { path: 'odd' }, { path: '', message: 'Whole file' }];
    expect(refusalProblems(LESSON1.text, { error: 'VALIDATION_FAILED', errors }, m)).toEqual([
      { line: nth('Solution (en):', 1), where: 'Exercise 2, Solution (en)', text: 'Refused.', reason: 'Raw HTML' },
      { line: nth('=== Widgets (sv)', 0), where: 'Widgets (sv)', text: 'Refused.', reason: 'No' },
      { where: 'odd', text: 'Refused.' },
      { text: 'Refused.', reason: 'Whole file' },
    ]);
    expect(refusalProblems(LESSON1.text, { error: 'CONFLICT', existing: [{ path: 'exercises.2.stem', name: 'A / B' }] }, m)).toEqual([
      { line: nth('Question (sv):', 2), where: 'Exercise 3, Question', text: 'Already in the course: A / B' },
    ]);
    expect(refusalProblems(LESSON1.text, { error: 'VALIDATION_FAILED', tooLongBy: 12, errors: [{ path: 'lesson.versions.en.body' }] }, m)).toEqual([
      { line: nth('=== Body (en)', 0), where: 'Body (en)', text: `${m.lessonTooLong} 12` },
    ]);
  });

  it('finds the line of a refused hint', () => {
    const errors = [{ path: 'exercises.2.hints.1.en', message: 'x' }, { path: 'exercises.2.hints[0].sv', message: 'x' }];
    expect(refusalProblems(LESSON1.text, { error: 'VALIDATION_FAILED', errors }, m)).toMatchObject([
      { line: nth('Hint 2 (en):', 0), where: 'Exercise 3, Hint 2 (en)' },
      { line: nth('Hint 1 (sv):', 0), where: 'Exercise 3, Hint 1 (sv)' },
    ]);
  });

  it('finds the line of a refused rule and typical error', () => {
    const { text } = sample('lesson-2.txt');
    const at = (start: string) => text.split('\n').findIndex((l) => l.startsWith(start)) + 1;
    const errors = ['exercises.1.answerRule', 'exercises.0.typicalErrors.1.answer', 'exercises.0.typicalErrors[1].feedback.en'].map((path) => ({ path, message: 'x' }));
    expect(refusalProblems(text, { error: 'VALIDATION_FAILED', errors }, m)).toMatchObject([
      { line: at('Answer rule:'), where: 'Exercise 2, Answer rule' },
      { line: at('Typical error 2:'), where: 'Exercise 1, Typical error 2' },
      { line: at('Typical error 2 (en):'), where: 'Exercise 1, Typical error 2 (en)' },
    ]);
  });

  it('says in the language of the console what is wrong with a {{a}} without random numbers', () => {
    const errors = [{ path: 'exercises.1.solution.en', message: 'english', placeholder: '{{a}}' }];
    expect(refusalProblems(LESSON1.text, { error: 'VALIDATION_FAILED', errors }, sv)).toEqual([
      { line: nth('Solution (en):', 1), where: 'Exercise 2, Solution (en)', text: expect.stringMatching(/^\{\{a\}\} får ett tal bara.*: \{a\}$/) as string },
    ]);
  });

  it('finds the question, the field and the line of a random number the route refused', () => {
    const { text } = sample('exam-questions.txt');
    const at = text.split('\n').indexOf('Random numbers:') + 1;
    const errors = [{ path: 'examQuestions.4.variables.1.step', message: 'No' }, { path: 'examQuestions.4.variables', message: 'Too many' }, { path: 'examQuestions.4.answerKey', message: 'Undefined for a = 2' }];
    const where = (field: string) => `Exam question 5, ${field}`;
    expect(refusalProblems(text, { error: 'VALIDATION_FAILED', errors }, m)).toEqual([
      { line: at + 2, where: where('Random numbers'), text: 'Refused.', reason: 'No' },
      { line: at, where: where('Random numbers'), text: 'Refused.', reason: 'Too many' },
      { line: at + 4, where: where('Answer key'), text: 'Refused.', reason: 'Undefined for a = 2' },
    ]);
  });

  it('explains a refusal without a place', () => {
    expect(refusalProblems('', { error: 'FORBIDDEN' }, m)).toEqual([{ text: m.errors['FORBIDDEN'] }]);
    expect(refusalProblems('', { error: 'INTERNAL' }, m)).toEqual([{ text: m.imports.noAnswer }]);
    expect(refusalProblems('', { error: 'toString' }, m)).toEqual([{ text: m.failed }]);
  });
});
