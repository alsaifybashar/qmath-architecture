import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { planImport, refusalProblems, type ChosenFile, type CourseNames } from './import-plan';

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
