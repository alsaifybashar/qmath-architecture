// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Exercise } from './api';
import { exerciseMessages } from './messages';
import { ExerciseItem } from './views';

const m = exerciseMessages('en');
let root: Root;
let draws: number;
/** The version of the question that exams and content have, and that its hint names. */
let version: number;
/** A submit waits for it. */
let gate: Promise<void> | undefined;
const section = () => document.querySelector('.qm-exercise') as HTMLElement;
const button = (name: string) => [...section().querySelectorAll('button')].find((b) => b.textContent === name);
const hints = () => [...section().querySelectorAll('.qm-exercise-hint')].map((h) => h.textContent);
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
const click = async (name: string, detail = 1) => {
  await act(async () => button(name)?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })));
  await settle();
};
const mount = async (exercise: Partial<Exercise>) => {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<ol><ExerciseItem student={{ id: 'A', since: 0 }} exercise={{ exerciseId: 'E', type: 'numeric', stem: 'Two plus two', ...exercise }} n={1} locale="en" m={m} latest={undefined} /></ol>));
  await settle();
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  draws = 0;
  version = 1;
  gate = undefined;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('/exercise-draws')) return Response.json({ items: [{ exerciseId: 'E', draw: `${version}.${++draws}`, stem: `Number ${draws}` }] });
    if (url.includes('/content/v1/exercises')) return Response.json({ items: [{ exerciseId: 'E', type: 'numeric', stem: '', randomNumbers: true, hints: [`Of version ${version}`] }] });
    if (init?.method === 'POST') await gate;
    if (init?.method === 'POST' && !String(init.body).includes(`"${version}.`)) return Response.json({ code: 'CONFLICT', extra: { draw: `${version}.${++draws}`, stem: `Number ${draws}` } }, { status: 409 });
    if (init?.method === 'POST') return Response.json({ exerciseId: 'E', status: 'GRADED', correct: true, solution: 'S', draw: `${version}.${draws}`, stem: `Number ${draws}` });
    return Response.json({ items: [] });
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('hints', () => {
  it('open one at a time before an answer, each read aloud, until the button is gone', async () => {
    await mount({ hints: ['Count $2$', 'Count **on**'] });
    expect(hints()).toEqual([]);
    await click('Show hint 1 of 2');
    expect(hints()).toEqual([expect.stringMatching(/^Hint 1Count /)]);
    expect(section().textContent).not.toContain('Count on');
    expect(document.activeElement?.textContent).toMatch(/^Hint 1/);
    await click('Show hint 2 of 2');
    expect(hints()[1]).toMatch(/^Hint 2Count on/);
    expect(document.activeElement?.textContent).toMatch(/^Hint 2/);
    expect([...section().querySelectorAll('button')].map((b) => b.textContent)).not.toContainEqual(expect.stringMatching(/hint/i));
  });

  it('opens one hint for a double click', async () => {
    await mount({ hints: ['One', 'Two', 'Three'] });
    await click('Show hint 1 of 3');
    await click('Show hint 2 of 3', 2);
    expect(hints()).toHaveLength(1);
  });

  it('shows nothing for an exercise without hints', async () => {
    await mount({});
    expect([...section().querySelectorAll('button')].map((b) => b.textContent)).toEqual([m.check]);
  });

  const type = () =>
    act(async () => {
      const field = section().querySelector('input') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, '1');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });

  it.each(['the answer', 'new numbers'])('give way to those of a new version that comes with %s', async (from) => {
    await mount({ stem: '', randomNumbers: true, hints: ['Of version 1'] });
    await click('Show hint 1 of 1');
    await type();
    if (from === 'new numbers') await click(m.check);
    version = 2;
    await click(from === 'new numbers' ? m.newNumbers : m.check);
    expect(section().textContent).toContain('Number 2');
    expect(hints()).toEqual([]);
    await click('Show hint 1 of 1');
    expect(hints()).toEqual([expect.stringMatching(/^Hint 1Of version 2/)]);
  });

  it('hand the focus to the new question when they go away while an answer is sent, and only then', async () => {
    for (const reading of [true, false]) {
      version = 1;
      await mount({ stem: '', randomNumbers: true, hints: ['Of version 1'] });
      await type();
      version = 2;
      let answer = () => {};
      gate = new Promise((resolve) => (answer = resolve));
      if (!reading) button(m.check)?.focus();
      await act(async () => button(m.check)?.click());
      if (reading) await act(async () => button('Show hint 1 of 1')?.click());
      expect(hints()).toHaveLength(Number(reading));
      answer();
      await settle();
      expect(section().textContent).toContain(m.changed);
      expect(document.activeElement?.className === 'qm-exercise-text').toBe(reading);
      if (reading) await act(async () => root.unmount());
      if (reading) document.body.replaceChildren();
    }
  });

  it('stay open when the student asks for new numbers', async () => {
    await mount({ stem: '', randomNumbers: true, hints: ['One', 'Two'] });
    await click('Show hint 1 of 2');
    await type();
    await click(m.check);
    await click(m.newNumbers);
    expect(section().textContent).toContain('Number 2');
    expect(hints()).toHaveLength(1);
    expect(button('Show hint 2 of 2')).toBeDefined();
  });

  describe('and the seconds of an answer', () => {
    let clock: number;
    let seen: ((entries: { isIntersecting: boolean }[]) => void) | undefined;
    const hide = (hidden: boolean) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const bodies = () => (fetchSpy.mock.calls as [string, RequestInit?][]).filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(String(init?.body)));
    let fetchSpy: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      clock = 1000;
      seen = undefined;
      vi.spyOn(performance, 'now').mockImplementation(() => clock);
      // A plain graded answer: no attempt ID and no draw.
      fetchSpy = vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'POST' ? Response.json({ status: 'GRADED', correct: false, score: 0, maxScore: 1, feedback: 'No', solution: 'S' }) : Response.json({ items: [] }));
      vi.stubGlobal('fetch', fetchSpy);
      vi.stubGlobal('IntersectionObserver', undefined);
    });
    afterEach(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      vi.restoreAllMocks();
    });

    it('count the visible time, and start again after each accepted answer with only the hints opened since', async () => {
      await mount({ hints: ['One', 'Two'] });
      await click('Show hint 1 of 2');
      await click('Show hint 2 of 2');
      await type();
      clock += 30_000;
      hide(true);
      clock += 600_000;
      hide(false);
      clock += 5_000;
      await click(m.check);
      expect(bodies()).toEqual([{ answer: 1, durationSec: 35, hintsUsed: 2 }]);
      clock += 4_000;
      await click(m.check);
      expect(bodies()[1]).toEqual({ answer: 1, durationSec: 4 });
    });

    it('wait for the exercise to be on screen again after an accepted answer', async () => {
      vi.stubGlobal('IntersectionObserver', class { constructor(cb: typeof seen) { seen = cb; } observe() {} disconnect() {} });
      await mount({});
      await type();
      await act(async () => seen?.([{ isIntersecting: true }]));
      clock += 5_000;
      await click(m.check);
      expect(bodies()).toEqual([{ answer: 1, durationSec: 5 }]);
      clock += 90_000;
      await act(async () => seen?.([{ isIntersecting: true }]));
      clock += 3_000;
      await click(m.check);
      expect(bodies()[1]).toEqual({ answer: 1, durationSec: 3 });
    });

    it('start when the exercise is first on screen, not at the load of the page', async () => {
      vi.stubGlobal('IntersectionObserver', class { constructor(cb: typeof seen) { seen = cb; } observe() {} disconnect() {} });
      await mount({});
      await type();
      clock += 50_000;
      await act(async () => seen?.([{ isIntersecting: true }]));
      clock += 7_000;
      await click(m.check);
      expect(bodies()).toEqual([{ answer: 1, durationSec: 7 }]);
    });
  });
});
