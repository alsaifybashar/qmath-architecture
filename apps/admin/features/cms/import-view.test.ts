import { describe, expect, it } from 'vitest';
import type { PlannedFile } from './import-plan';
import { currentStep, formatSize, totals, typeCounts, verdicts } from './import-view';

const ok = (name: string, extra: Partial<PlannedFile> = {}): PlannedFile => ({ name, problems: [], newTopics: [], ...extra });
const bad = (name: string, n = 1): PlannedFile => ({ name, problems: Array.from({ length: n }, () => ({ text: 'x' })), newTopics: [] });

describe('typeCounts', () => {
  it('counts per type in a fixed order and leaves out types that do not occur', () => {
    expect(typeCounts([{ type: 'numeric' }, { type: 'mc' }, { type: 'numeric' }, { type: 'tf' }])).toEqual([
      { type: 'mc', count: 1 },
      { type: 'tf', count: 1 },
      { type: 'numeric', count: 2 },
    ]);
  });
  it('keeps an unknown type rather than dropping it, and takes no questions', () => {
    expect(typeCounts([{ type: 'odd' as 'mc' }])).toEqual([{ type: 'odd', count: 1 }]);
    expect(typeCounts()).toEqual([]);
  });
});

describe('verdicts', () => {
  it('marks files after the first stop as not imported yet, and the stop itself by its cause', () => {
    expect(verdicts([ok('a'), bad('b'), ok('c')])).toEqual(['ready', 'errors', 'waiting']);
    expect(verdicts([ok('a'), ok('b'), ok('c')], 'b')).toEqual(['ready', 'refused', 'waiting']);
  });
  it('is ready everywhere without a stop, and for no files', () => {
    expect(verdicts([ok('a'), ok('b')])).toEqual(['ready', 'ready']);
    expect(verdicts([])).toEqual([]);
  });
  it('lets a file with errors win over a later one, which is waiting even if it has errors itself', () => {
    expect(verdicts([bad('a'), bad('b')])).toEqual(['errors', 'errors']);
  });
});

describe('totals', () => {
  it('counts errors of every file but new names only of files the import reaches', () => {
    const plan = [ok('a', { newTopics: [{ sv: 'a', en: 'a' }], newChapter: { sv: 'k', en: 'c' } }), bad('b', 3), ok('c', { newTopics: [{ sv: 'x', en: 'x' }] })];
    expect(totals(plan, verdicts(plan))).toMatchObject({ files: 3, ready: 1, errorFiles: 1, errors: 3, newTopics: 1, newChapters: 1, exercises: 0 });
  });
  it('is empty for no files', () => {
    expect(totals([], [])).toMatchObject({ files: 0, ready: 0, errors: 0 });
  });
});

describe('currentStep', () => {
  it('follows the flow', () => {
    expect(currentStep(0, 0, false)).toBe(1);
    expect(currentStep(2, 0, false)).toBe(2);
    expect(currentStep(2, 4, false)).toBe(3);
    expect(currentStep(0, 0, true)).toBe(4);
  });
});

describe('formatSize', () => {
  it('writes bytes and kilobytes', () => {
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(1500)).toBe('1.5 kB');
    expect(formatSize(48_000)).toBe('48 kB');
  });
});
