// @vitest-environment happy-dom
import { formulaBlocks, LessonBody, renderInline } from '@qmath/render';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '../../i18n/config';
import { formulaMessages } from './messages';
import { FormulaSheetPage } from './views';

const chain = ':::formula Chain rule for $f$\n$$f(g(x))$$\n:::';
const code = ':::formula Program\n```\n:::\nsecret code\n```\n:::';
const twins = ':::formula Limit\nfirst secret\n:::\n\n:::formula Limit\nsecond secret\n:::';

let root: Root;
const text = () => document.body.textContent ?? '';
const buttons = () => [...document.querySelectorAll('button')].map((b) => b.textContent);
const heading = () => document.querySelector('h2');
const press = async (name: string) => {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent === name);
  expect(button, name).toBeDefined();
  await act(async () => button?.click());
};
const open = async (lessons: string[], locale: Locale = 'en') => {
  const data = { title: 'Calculus', lessons: lessons.map((markdown, i) => ({ lessonId: `L${i + 1}`, title: `Lesson ${i + 1}`, markdown })), premiumFormulas: true };
  await act(async () =>
    root.render(<FormulaSheetPage locale={locale} courseId="C1" sheet={{ state: 'ok', data }} renderer={{ state: 'ok', data: { LessonBody, formulaBlocks, renderInline } }} />),
  );
};
const m = formulaMessages('en');
/** Judges the present card, and returns the text of its formula. */
const judge = async (known: (formula: string) => boolean) => {
  await press(m.show);
  const formula = document.querySelector('figure')?.textContent ?? '';
  await press(known(formula) ? m.knew : m.notYet);
  return formula;
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // The cards keep the order of the sheet, unless a test says otherwise.
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.stubGlobal('fetch', vi.fn());
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  expect(fetch).not.toHaveBeenCalled();
  expect(localStorage.length + sessionStorage.length).toBe(0);
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('test yourself', () => {
  it('asks for the title with its maths, and has the formula in the page only after it is asked for', async () => {
    await open([chain, code]);
    await press(m.test);
    expect(heading()?.textContent).toContain('Chain rule for');
    expect(heading()?.querySelector('.katex')).not.toBeNull();
    expect(document.activeElement).toBe(heading());
    expect(text()).toContain('From the lesson Lesson 1');
    expect(text()).toContain('2 formulas left');
    expect(text()).toContain(m.selfJudged);
    expect(document.querySelector('figure')).toBeNull();
    expect(document.body.innerHTML).not.toMatch(/f\(g\(x\)\)|secret|Program/);
    expect(buttons()).toEqual([m.backToSheet, m.show]);

    const live = document.querySelector('.qm-formula-test [aria-live="polite"]');
    await press(m.show);
    expect(document.querySelectorAll('figure')).toHaveLength(1);
    // The region was there before the formula, so the formula is read aloud.
    expect(live?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(m.formula);
    expect(document.activeElement?.querySelector('figure figcaption + * .katex-display')).not.toBeNull();
    expect(buttons()).toEqual([m.backToSheet, m.knew, m.notYet]);

    await press(m.knew);
    expect(heading()?.textContent).toBe('Program');
    expect(document.activeElement).toBe(heading());
    expect(document.querySelector('figure')).toBeNull();
    await press(m.show);
    expect(document.querySelector('figure code')?.textContent).toBe(':::\nsecret code\n');
  });

  it('brings a card back after the others until it is known, and counts only the first time', async () => {
    await open([chain, twins]);
    await press(m.test);
    let misses = 0;
    const seen = [];
    while (buttons().includes(m.show)) seen.push(await judge((f) => !f.includes('first') || (misses += 1) > 2));
    expect(seen.map((f) => /first|second|Chain/.exec(f)?.[0])).toEqual(['Chain', 'first', 'second', 'first', 'first']);
    expect(document.activeElement).toBe(heading());
    expect(heading()?.textContent).toBe(m.doneHeading);
    expect(text()).toContain('You knew 2 of 3 formulas the first time, and the rest in the end.');
    expect([...document.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['LimitLesson 2']);
    expect(document.querySelector('li a')?.getAttribute('href')).toBe('/en/courses/C1/lessons/L2');
    expect(text()).not.toContain('secret');

    // Only the missed one of the two equal titles, and then all of them.
    await press(m.testMissed);
    expect(text()).toContain('1 formula left');
    expect(document.activeElement).toBe(heading());
    expect(await judge(() => true)).toContain('first');
    expect(text()).toContain('You knew the formula the first time.');
    expect(buttons()).toEqual([m.backToSheet, m.testAll]);
    await press(m.testAll);
    expect(text()).toContain('3 formulas left');
  });

  it('works with one formula, in Swedish: it comes back at once, hidden again', async () => {
    const sv = formulaMessages('sv');
    await open([twins.split('\n\n')[0] ?? ''], 'sv');
    await press(sv.test);
    await press(sv.show);
    await press(sv.notYet);
    expect(text()).toContain('1 formel kvar');
    expect(text()).not.toContain('secret');
    expect(document.activeElement).toBe(heading());
    await press(sv.show);
    await press(sv.knew);
    expect(text()).toContain('Du kunde inte formeln första gången, men du kunde den till slut.');
    // "Only these" would be the same as "all".
    expect(buttons()).toEqual([sv.backToSheet, sv.testAll]);
  });

  it('takes the cards in random order over the whole course', async () => {
    vi.mocked(Math.random).mockReturnValueOnce(0.9).mockReturnValueOnce(0.5).mockReturnValueOnce(0.1);
    await open([chain, twins]);
    await press(m.test);
    const seen = [];
    while (buttons().includes(m.show)) seen.push(await judge(() => true));
    expect(seen.map((f) => /first|second|Chain/.exec(f)?.[0])).toEqual(['second', 'first', 'Chain']);
    expect(document.querySelector('li')).toBeNull();
  });

  it('goes back to the whole sheet at any time, with the focus on the button', async () => {
    await open([chain, twins]);
    const sheet = document.body.innerHTML;
    for (const steps of [[], [m.show], [m.show, m.notYet]]) {
      await press(m.test);
      for (const step of steps) await press(step);
      expect(text()).not.toContain(m.premiumRequired);
      await press(m.backToSheet);
      expect(document.body.innerHTML).toBe(sheet);
      expect(document.activeElement?.textContent).toBe(m.test);
    }
  });

  it('ignores the second click of a double click and a held Enter', async () => {
    await open([chain, twins]);
    const send = (name: string, event: Event) => act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === name)?.dispatchEvent(event));
    const secondClick = () => new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 });
    const enter = (repeat: boolean) => new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
    for (const [name, after] of [[m.test, m.backToSheet], [m.show, m.knew], [m.knew, m.show]] as const) {
      await press(name);
      const page = document.body.innerHTML;
      await send(after, secondClick());
      expect(document.body.innerHTML, name).toBe(page);
      // The browser makes the click of a held Enter from the key, unless that is prevented.
      const held = enter(true);
      await send(after, held);
      expect(held.defaultPrevented, name).toBe(true);
    }
    const first = enter(false);
    await send(m.backToSheet, first);
    expect(first.defaultPrevented).toBe(false);
  });

  it('leaves out a formula with only a title, which stays on the sheet', async () => {
    const empty = ':::formula Only a title\n:::';
    await open([empty]);
    expect(buttons()).toEqual([m.print]);
    await open([`${empty}\n\n${chain}`]);
    expect(text()).toContain('Only a title');
    await press(m.test);
    expect(text()).toContain('1 formula left');
    expect(heading()?.textContent).toContain('Chain rule');
  });

  it('styles only its own titles and list, and leaves no empty row of buttons in print', async () => {
    const css = readFileSync(`${import.meta.dirname}/formulas.css`, 'utf8').replace(/\/\*.*?\*\//gs, '');
    const [screen = '', print = ''] = css.split('@media print');
    const rules = [...screen.matchAll(/([^{}]+)\{/g)].flatMap(([, s = '']) => s.split(',')).map((s) => s.trim()).filter((s) => s.startsWith('.'));
    expect(rules).toContain('.qm-formula-test > h2');
    await open([':::formula Rules\n## A\n- [a](https://example.org) *b*\n\n### B\n:::']);
    await press(m.test);
    await press(m.show);
    const inside = [...document.querySelectorAll('figure *')];
    expect(inside.length).toBeGreaterThan(5);
    for (const rule of rules) expect(inside.filter((e) => e.matches(rule)), rule).toEqual([]);

    await press(m.backToSheet);
    expect(print).toMatch(/\.qm-formulas > \.qm-actions \{\s*display: none;/);
    expect(document.querySelector('.qm-formulas > .qm-actions button')?.textContent).toBe(m.print);
  });

  it('is not offered when the file holds no whole formula', async () => {
    await open([':::formula Broken\ntext']);
    expect(buttons()).toEqual([m.print]);
  });

  it('says how it went for each count', () => {
    expect([m.knewFirst(0, 1), m.knewFirst(0, 3), m.knewFirst(1, 3), m.knewFirst(3, 3)]).toEqual([
      'You did not know the formula the first time, but you did in the end.',
      'You did not know any of the 3 formulas the first time, but you did in the end.',
      'You knew 1 of 3 formulas the first time, and the rest in the end.',
      'You knew 3 of 3 formulas the first time.',
    ]);
  });
});
