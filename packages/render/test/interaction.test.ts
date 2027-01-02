import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { act, createElement, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RenderLocale } from '../src/messages.js';
import Combination from '../src/widgets/combination.js';
import Data from '../src/widgets/data-figure.js';
import Eigen from '../src/widgets/eigen.js';
import Network from '../src/widgets/network.js';
import Pose from '../src/widgets/pose.js';
import Rank from '../src/widgets/rank.js';
import Rows from '../src/widgets/rows-figure.js';
import Space from '../src/widgets/space-figure.js';
import Orbit from '../src/widgets/orbit-figure.js';
import Shift from '../src/widgets/shift.js';
import Matrix from '../src/widgets/matrix.js';
import Projection from '../src/widgets/projection.js';
import Singular from '../src/widgets/singular.js';
import { parseWidget } from '../src/widgets/registry.js';

// The student app's own packages, so that this one needs no further dependency.
const require = createRequire(new URL('../../../apps/web/package.json', import.meta.url));
interface Page {
  document: Document;
  KeyboardEvent: typeof KeyboardEvent;
  Event: typeof Event;
  HTMLElement: typeof HTMLElement;
  HTMLInputElement: typeof HTMLInputElement;
}
const { Window } = require('happy-dom') as { Window: new () => Page };

const window = new Window();
const { document } = window;
document.body.innerHTML = '<div id="root"></div>';
// React looks for these when it is loaded.
Object.assign(globalThis, { window, document });
const { createRoot } = require('react-dom/client') as { createRoot: (at: Element) => { render: (node: unknown) => void; unmount: () => void } };
let frames = new Map<number, (now: number) => void>();
let root: ReturnType<typeof createRoot>;
let now = 0;

beforeEach(() => {
  frames = new Map();
  now = 1000;
  let id = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (frame: (now: number) => void) => (frames.set(++id, frame), id));
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => frames.delete(frame));
  calm(false);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const calm = (matches: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches && query === '(prefers-reduced-motion: reduce)' }));
const open = (component: unknown, raw: unknown) => {
  const parsed = parseWidget(raw);
  if (!parsed.ok) throw new Error(parsed.errors.join());
  root = createRoot(document.getElementById('root') as Element);
  act(() => root.render(createElement(component as ComponentType<{ widget: unknown; locale: RenderLocale }>, { widget: parsed.widget, locale: 'en' })));
};
/** Lets the page draw once, `ms` later. */
const pass = (ms: number) => {
  now += ms;
  const due = [...frames.values()];
  frames.clear();
  act(() => due.forEach((frame) => frame(now)));
};
const press = (name: string, label?: string) =>
  act(() => Array.from(document.querySelectorAll('button')).find((b) => (label === undefined ? b.textContent === name : b.getAttribute('aria-label') === label))?.dispatchEvent(new window.Event('click', { bubbles: true })));
const handle = (i = 0) => document.querySelectorAll('[role=slider]')[i];
/** A finger or the mouse on a handle, in pixels of a picture that is 424 wide and 100 from the left and 50 from the top. */
const point = (type: string, x: number, y: number, i = 0) => {
  const event = Object.assign(new window.Event(type, { bubbles: true }), { button: 0, pointerId: 1, clientX: x, clientY: y });
  act(() => handle(i)?.dispatchEvent(event));
};
const button = () => document.querySelector('button')?.textContent;
const heard = () => document.querySelector('output .qm-widget-said')?.textContent ?? '';
const vector = () => document.querySelector('[role=slider]')?.getAttribute('aria-valuetext');
const vectorAt = () => vector()?.match(/-?[\d.]+/g)?.map(Number);
const key = (name: string) => {
  const event = new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  act(() => document.querySelector('[role=slider]')?.dispatchEvent(event));
  return event.defaultPrevented;
};
const slide = (i: number, to: number) => {
  const input = document.querySelectorAll('input')[i] as HTMLInputElement;
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set?.call(input, String(to));
  act(() => input.dispatchEvent(new window.Event('input', { bubbles: true })));
};
const MATRICES = [[[1, 2], [2, 1]], [[1, -0.5], [0, 1]], [[0, 8], [0, 0]]];
const EIGEN = { type: 'eigen', matrix: [[1, 2], [2, 1]], vector: [2, 0] };

describe('a turn that the student starts', () => {
  it('takes 5 seconds, and brings v back', () => {
    open(Eigen, EIGEN);
    expect(frames.size).toBe(0);
    press('Turn v around');
    pass(16);
    expect(button()).toBe('Pause');
    pass(1250);
    expect(vector()).toBe('v = (0, 2)');
    pass(3700);
    expect(button()).toBe('Pause');
    pass(50);
    expect(button()).toBe('Turn v around');
    expect(vector()).toBe('v = (2, 0)');
    expect(frames.size).toBe(0);
  });

  it('stops at Pause, and only then tells where', () => {
    open(Eigen, EIGEN);
    const before = heard();
    press('Turn v around');
    pass(16);
    pass(1250);
    expect(heard()).toBe(before);
    press('Pause');
    expect(frames.size).toBe(0);
    pass(500);
    expect(vector()).toBe('v = (0, 2)');
    expect(heard()).toContain('v = (0, 2), Av = (4, 2)');
  });

  it('is one step under reduced motion', () => {
    calm(true);
    open(Eigen, EIGEN);
    press('Turn v around');
    expect(frames.size).toBe(0);
    expect(button()).toBe('Turn v around');
    expect(vector()).toBe('v ≈ (1.932, 0.518)');
  });

  it('works for a picture of space too', () => {
    const degrees = () => document.querySelector('input')?.getAttribute('aria-valuetext');
    open(Projection, { type: 'projection', vector: [1, 2, 3], onto: [[1, 0, 0]] });
    press('Turn the picture around');
    pass(16);
    pass(2500);
    expect(degrees()).toBe('60°');
    press('Pause');
    pass(500);
    expect(degrees()).toBe('60°');
    calm(true);
    press('Turn the picture around');
    expect(degrees()).toBe('75°');
  });
});

describe('the controls', () => {
  it('each slider changes its own entry, and the matrix shows them in their places', () => {
    open(Matrix, { type: 'transform', matrix: [[1, 0], [0, 1]] });
    // The stops are tenths from -3: number 32 is 0.2, 33 is 0.3, 34 is 0.4 and 35 is 0.5.
    [32, 33, 34, 35].forEach((stop, i) => slide(i, stop));
    expect(document.body.innerHTML).toContain('\\begin{pmatrix} a &amp; b \\\\ c &amp; d \\end{pmatrix} = \\begin{pmatrix} 0.2 &amp; 0.3 \\\\ 0.4 &amp; 0.5 \\end{pmatrix}');
    expect(document.querySelector('output')?.textContent).toContain('e₁ = (1, 0) → (0.2, 0.4), e₂ = (0, 1) → (0.3, 0.5)');
  });

  it('arrow keys move the vector, and Home and End leave the page where it is', () => {
    open(Eigen, EIGEN);
    expect([key('ArrowUp'), vector()]).toEqual([true, 'v = (2, 0.1)']);
    expect([key('Home'), key('End'), vector()]).toEqual([true, true, 'v = (2, 0.1)']);
    expect(key('Tab')).toBe(false);
  });
});

describe('dragging', () => {
  beforeEach(() => {
    Object.assign(window.HTMLElement.prototype, {
      getBoundingClientRect: () => ({ left: 100, top: 50, width: 424, height: 424 }),
      setPointerCapture: () => undefined,
    });
  });

  it('moves the vector as far as the finger, to the right and up', () => {
    open(Combination, { type: 'combination', vectors: [[2, 1], [1, 2]] });
    // 36 pixels are 1. The finger takes hold 8 pixels beside the tip of w, and w does not jump there.
    const [x, y] = [100 + 212 + 36 + 8, 50 + 212 - 72];
    point('pointermove', x + 72, y, 1);
    expect(handle(1)?.getAttribute('aria-valuetext')).toBe('w = (1, 2)');
    point('pointerdown', x, y, 1);
    point('pointermove', x + 72, y - 36, 1);
    expect(handle(1)?.getAttribute('aria-valuetext')).toBe('w = (3, 3)');
    point('pointerup', x + 72, y - 36, 1);
    point('pointermove', x, y, 1);
    expect(handle(1)?.getAttribute('aria-valuetext')).toBe('w = (3, 3)');
    expect(vector()).toBe('v = (2, 1)');
  });

  it('a tap in the picture moves the nearest vector there', () => {
    open(Combination, { type: 'combination', vectors: [[2, 1], [1, 2]] });
    const tap = Object.assign(new window.Event('click', { bubbles: true }), { clientX: 100 + 212 + 36, clientY: 50 + 212 - 108 });
    act(() => document.querySelector('.qm-widget-stage')?.dispatchEvent(tap));
    expect([vector(), handle(1)?.getAttribute('aria-valuetext')]).toEqual(['v = (2, 1)', 'w = (1, 3)']);
  });

  it.each<[string, () => void]>([
    ['a drag', () => (point('pointerdown', 384, 262), point('pointermove', 384, 226))],
    ['a key', () => key('ArrowUp')],
    ['a slider', () => slide(0, 0)],
    ['a ready matrix', () => press('', 'The matrix with rows (1, -0.5) and (0, 1)')],
  ])('%s stops the turn', (_, act) => {
    open(Eigen, { ...EIGEN, matrices: MATRICES });
    press('Turn v around');
    pass(16);
    pass(1250);
    act();
    expect(frames.size).toBe(0);
    expect(button()).toBe('Turn v around');
  });

  it('a figure that leaves the page stops too', () => {
    open(Eigen, EIGEN);
    press('Turn v around');
    pass(16);
    expect(frames.size).toBe(1);
    act(() => root.unmount());
    expect(frames.size).toBe(0);
  });
});

describe('the names of the vectors', () => {
  it('stay where they are while a vector moves, and a handle keeps its name', () => {
    open(Combination, { type: 'combination', vectors: [[2, 1], [1, 2]], weights: [1.5, -1] });
    const places = () => new Map(Array.from(document.querySelectorAll('.qm-widget-name text')).map((text) => [text.textContent, [Number(text.getAttribute('x')), Number(text.getAttribute('y')) - 7] as const]));
    const away = ([a, b]: readonly number[] = [], [c, d]: readonly number[] = []) => Math.hypot((a ?? NaN) - (c ?? NaN), (b ?? NaN) - (d ?? NaN));
    let before = places();
    let jumps = 0;
    for (let i = 1; i <= 24; i++) {
      key('ArrowLeft');
      const names = places();
      for (const [name, at] of names) if (away(before.get(name), at) > 30) jumps++;
      expect(away(names.get('v'), [36 * (2 - i / 10), -36])).toBeLessThan(45);
      expect(away(names.get('w'), [36, -72])).toBeLessThan(45);
      before = names;
    }
    // Where an arrow passes the tip of another, a name has to. It was 10 when each picture was drawn on its own.
    expect(jumps).toBeLessThanOrEqual(4);
  });
});

describe('what the student finds', () => {
  const verdict = () => document.querySelector('.qm-widget-verdict')?.textContent;

  it('has a mark only for an eigenvector', () => {
    open(Eigen, EIGEN);
    expect(verdict()).toBe('v and Av do not lie on the same line.');
    for (let i = 0; i < 20; i++) key('ArrowUp');
    expect(vector()).toBe('v = (2, 2)');
    expect(verdict()).toMatch(/^✓ /);
    key('ArrowUp');
    expect(verdict()).toBe('v and Av do not lie on the same line.');
  });

  it('the power method goes as in the text: (1, 1/2), then (1, 4/5), one step for each press', () => {
    open(Eigen, { type: 'eigen', matrix: [[2, 1], [1, 2]], vector: [1, 0], power: true });
    const seen = Array.from({ length: 3 }, () => (press('Multiply v by A and scale'), vector()));
    expect(seen).toEqual(['v = (1, 0.5)', 'v = (1, 0.8)', 'v ≈ (1, 0.929)']);
    expect(frames.size).toBe(0);
  });

  it('the power method divides by the component that is largest in absolute value, with its sign', () => {
    open(Eigen, { type: 'eigen', matrix: [[-5.1, 5.7], [-3.8, 4.4]], vector: [1, 0], power: true });
    expect(Array.from({ length: 2 }, () => (press('Multiply v by A and scale'), vector()))).toEqual(['v ≈ (1, 0.745)', 'v ≈ (1, 0.611)']);
  });

  it.each([[[2, 1], [1, 2]], [[0.7, 0.6], [0.3, 0.4]], [[0.5, 0.2], [0.4, 0.7]], [[-5.1, 5.7], [-3.8, 4.4]]])('the power method only comes close to an eigenvector: %j %j', (...matrix) => {
    open(Eigen, { type: 'eigen', matrix, vector: [1, 0], power: true });
    const first = (i: number) => (press('Multiply v by A and scale'), `${i}: ${heard()}`);
    const steps = Array.from({ length: 60 }, (_, i) => first(i + 1));
    expect(steps.filter((text) => /is an eigenvector|✓/.test(text))).toEqual([]);
    const close = steps.findIndex((text) => text.includes('almost on the same line'));
    expect(close).toBeGreaterThan(1);
    for (const text of steps.slice(close)) expect(text).toMatch(/almost on the same line, but not quite\.\nv ≈ .*, Av ≈ .*\nAngle between them: (less than 0\.1|more than 179\.9)°/);
    expect(document.querySelector('.qm-widget-verdict.qm-widget-shape')).toBeNull();
  });

  const MULTIPLY = 'Multiply v by A and scale';
  const start = (matrix: number[][], vector: number[], more = {}) => open(Eigen, { type: 'eigen', matrix, vector, power: true, ...more });
  const choose = (rows: string) => press('', `The matrix with rows ${rows}`);

  it.each([
    [[[2, 1], [1, 2]], [1, 1], [1, -1]],
    [[[0.7, 0.6], [0.3, 0.4]], [1, 0.5], [1, -1]],
    [[[0.5, 0.2], [0.4, 0.7]], [0.5, 1], [1, -1]],
    [[[-5.1, 5.7], [-3.8, 4.4]], [1, 1], [3, 2]],
  ])('an eigenvector stays one through 40 steps of the power method, on each line: %j', (matrix, ...vectors) => {
    for (const [i, vector] of vectors.entries()) {
      if (i > 0) act(() => root.unmount());
      start(matrix, vector);
      const steps = Array.from({ length: 40 }, () => (press(MULTIPLY), heard()));
      expect(new Set(steps).size).toBe(1);
      expect(steps[0]).toMatch(/^v and Av lie on the same line\.[^]*so v is an eigenvector/);
      const [x = 0, y = 0] = vector;
      const largest = Math.abs(y) > Math.abs(x) ? y : x;
      expect(vectorAt()).toEqual([x / largest, y / largest].map((n) => expect.closeTo(n, 3)));
    }
  });

  it('a step that only came close gets no tick from a change of the matrix and back', () => {
    start([[2, 1], [1, 2]], [1, 0], { matrices: [[[2, 1], [1, 2]], [[0.7, 0.6], [0.3, 0.4]], [[0, -1], [1, 0]], [[3, 0], [0, 3]]] });
    for (let i = 0; i < 30; i++) press(MULTIPLY);
    for (const other of ['(0.7, 0.6) and (0.3, 0.4)', '(3, 0) and (0, 3)']) {
      choose(other);
      choose('(2, 1) and (1, 2)');
      expect(heard()).toContain('almost on the same line');
    }
    // A quarter turn takes it from one line of the first matrix to the other.
    choose('(0, -1) and (1, 0)');
    press(MULTIPLY);
    expect(vectorAt()).toEqual([-1, 1]);
    choose('(2, 1) and (1, 2)');
    expect(heard()).toContain('almost on the same line');
  });

  it('a step is an eigenvector of another matrix when it lies on its line, or when every vector does', () => {
    start([[2, 1], [1, 2]], [1, 0], { matrices: [[[0.7, 0.6], [0.3, 0.4]]] });
    press(MULTIPLY);
    choose('(0.7, 0.6) and (0.3, 0.4)');
    expect(heard()).toContain('v = (1, 0.5), Av = (1, 0.5).\nAv = 1 · v, so v is an eigenvector');
    act(() => root.unmount());
    start([[3, 0], [0, 2]], [1, 1]);
    for (let i = 0; i < 20; i++) press(MULTIPLY);
    expect(heard()).toContain('almost');
    slide(0, 50);
    expect(heard()).toContain('Av = 2 · v, so v is an eigenvector');
  });

  it('the power method keeps a vector that is an eigenvector, and one step is enough when A takes the plane to a line', () => {
    open(Eigen, { type: 'eigen', matrix: [[2, 1], [1, 2]], vector: [1, 1], power: true });
    press('Multiply v by A and scale');
    expect(heard()).toContain('v is an eigenvector with the eigenvalue 3.');
    act(() => root.unmount());
    open(Eigen, { type: 'eigen', matrix: [[1, 2], [2, 4]], vector: [1, 0], power: true });
    press('Multiply v by A and scale');
    expect(heard()).toContain('v is an eigenvector with the eigenvalue 5.');
  });

  it('a vector drawn to a line after the power method is an eigenvector again', () => {
    open(Eigen, { type: 'eigen', matrix: [[2, 1], [1, 2]], vector: [1, 0], power: true });
    for (let i = 0; i < 12; i++) press('Multiply v by A and scale');
    expect(heard()).toContain('almost');
    key('ArrowRight');
    key('ArrowUp');
    expect(heard()).toContain('v = (1.1, 1.1), Av = (3.3, 3.3).\nAv = 3 · v, so v is an eigenvector');
  });

  it('the longest and the shortest Ax can be reached with the arrow keys, and left again', () => {
    open(Singular, { type: 'singular', matrix: [[1, 2], [-2, -1]], range: 3 });
    const told = () => document.body.textContent ?? '';
    const until = (name: string, text: string) => {
      for (let i = 0; i < 40 && !told().includes(text); i++) key(name);
      return told().includes(text);
    };
    expect(until('ArrowUp', 'largest length')).toBe(true);
    key('ArrowUp');
    expect(told()).not.toContain('largest length');
    expect(until('ArrowLeft', 'smallest length')).toBe(true);
    key('ArrowLeft');
    expect(told()).not.toContain('smallest length');
  });

  it('each button keeps room for its other word', () => {
    open(Eigen, EIGEN);
    const words = () => Array.from(document.querySelectorAll<HTMLElement>('button[data-room]')).map((b) => [b.textContent, b.dataset['room']]);
    const first = words();
    press('Turn v around');
    press('Show the eigenvector lines');
    expect(words()).toEqual(first.map(([word, other]) => [other, word]));
    expect(first).toHaveLength(2);
  });

  it.each([[Eigen, { ...EIGEN, matrices: MATRICES }], [Matrix, { type: 'transform', matrix: [[1, 2], [2, 1]], matrices: MATRICES }], [Eigen, { ...EIGEN, matrices: MATRICES, fixedMatrix: true }]])('the matrices from the text can be chosen (%#)', (component, widget) => {
    open(component, widget);
    const chosen = () => Array.from(document.querySelectorAll('[aria-pressed]')).map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')]);
    expect(document.querySelector('[role=group]')?.textContent).toMatch(/^Matrices to choose from/);
    expect(chosen()).toEqual([['The matrix with rows (1, 2) and (2, 1)', 'true'], ['The matrix with rows (1, -0.5) and (0, 1)', 'false'], ['The matrix with rows (0, 8) and (0, 0)', 'false']]);
    press('', 'The matrix with rows (1, -0.5) and (0, 1)');
    expect(chosen().map(([, isChosen]) => isChosen)).toEqual(['false', 'true', 'false']);
    expect(document.body.innerHTML).toContain('= \\begin{pmatrix} 1 &amp; -0.5 \\\\ 0 &amp; 1 \\end{pmatrix}<');
    if (document.querySelector('input')) {
      slide(0, 0);
      expect(document.body.textContent).toContain('a = -8');
      expect(chosen().map(([, isChosen]) => isChosen)).toEqual(['false', 'false', 'false']);
    }
  });
});

describe('a story', () => {
  const say = (en: string) => ({ say: { en, sv: en } });
  const STORY = { ...EIGEN, vector: [1, 0], story: [say('Follow v.'), { ...say('A moves the plane.'), apply: true }, { ...say('Turn v.'), vector: [1, 1] }] };
  const label = (name: string) => press('', name);
  const sentence = () => document.querySelector('.qm-widget-story p')?.textContent;
  const values = () => document.querySelector('output [aria-hidden]')?.textContent ?? document.querySelector('output')?.textContent;
  /** One step with its rest. */
  const whole = () => (pass(16), pass(2600));

  it('stands still until the student plays it, and does not tell what A does before it is shown', () => {
    open(Eigen, STORY);
    expect(frames.size).toBe(0);
    expect(sentence()).toBe('Follow v.');
    expect(values()).toBe('v = (1, 0)');
    expect(document.body.textContent).not.toContain('Turn v around');
  });

  it('plays all steps with a rest at each, and ends on the exact numbers', () => {
    open(Eigen, STORY);
    label('Play');
    whole();
    expect(sentence()).toBe('A moves the plane.');
    expect(document.querySelector('output')?.textContent).toContain('Av = (1, 2)');
    expect(document.querySelector('.qm-widget-product')?.className).not.toContain('open');
    pass(1400);
    expect(sentence()).toBe('A moves the plane.');
    pass(200);
    pass(1300);
    expect(sentence()).toBe('Turn v.');
    pass(1300);
    expect(frames.size).toBe(0);
    expect(vector()).toBe('v = (1, 1)');
    expect(heard()).toContain('Av = (3, 3)');
    label('Play');
    expect(sentence()).toBe('Follow v.');
  });

  it('goes one step on and back, and no further than the ends', () => {
    open(Eigen, STORY);
    label('Previous step');
    expect(sentence()).toBe('Follow v.');
    label('Next step');
    whole();
    expect(frames.size).toBe(0);
    expect(sentence()).toBe('A moves the plane.');
    label('Previous step');
    expect(sentence()).toBe('Follow v.');
  });

  it('stops where the student pauses or drags the line, and a screen reader hears nothing while it moves', () => {
    open(Eigen, STORY);
    const before = heard() || values();
    label('Play');
    pass(16);
    pass(1300);
    expect(heard()).toBe(before);
    label('Pause');
    expect(frames.size).toBe(0);
    slide(0, 40);
    expect(vector()).toBe('v = (1, 1)');
  });

  it('is left when the student moves v, and a step leads back to it', () => {
    open(Eigen, STORY);
    slide(0, 40);
    key('ArrowRight');
    expect(vector()).toBe('v = (1.1, 1)');
    expect(sentence()).toContain('You have changed the figure');
    label('Next step');
    expect(vector()).toBe('v = (1, 1)');
    expect(sentence()).toBe('Turn v.');
  });

  it('jumps from step to step under reduced motion', () => {
    calm(true);
    open(Eigen, STORY);
    label('Play');
    expect(frames.size).toBe(0);
    expect(sentence()).toBe('A moves the plane.');
  });

  it('starts over at the first step, also under reduced motion', () => {
    open(Eigen, STORY);
    slide(0, 40);
    label('Play');
    pass(16);
    pass(1400);
    expect(sentence()).toBe('Follow v.');
    label('Pause');
    calm(true);
    slide(0, 40);
    label('Play');
    expect(sentence()).toBe('Follow v.');
    label('Play');
    expect(sentence()).toBe('A moves the plane.');
  });

  it('tells the place within a step', () => {
    open(Eigen, STORY);
    slide(0, 27);
    expect(document.querySelector('input')?.getAttribute('aria-valuetext')).toBe('Step 3 of 3, 35%');
  });

  it('keeps Av while A moves the plane a second time', () => {
    open(Eigen, { ...STORY, story: [...STORY.story, { ...say('Again.'), apply: true }] });
    slide(0, 50);
    expect(heard()).toContain('Av = (3, 3)');
    expect(Array.from(document.querySelectorAll('svg text')).map((text) => text.textContent)).toContain('Av');
  });

  const space = (story: object[], more: object = {}) => ({ type: 'space', vectors: [{ name: 'a', at: [3, 0, 0] }, { name: 'b', at: [0, 3, 0] }], story, ...more });
  const drawn = () => Array.from(document.querySelectorAll('svg .qm-widget-curve-4, svg .qm-widget-shape, svg polygon, svg [stroke-dasharray]')).map((e) => e.outerHTML).join('\n');

  it('ends on the line of the vector that is left when a span shrinks', () => {
    open(Space, space([{ ...say('1'), span: ['a', 'b'] }, { ...say('2'), span: ['b'] }]));
    slide(0, 20);
    const shrunk = drawn();
    expect(shrunk).not.toBe('');
    open(Space, space([{ ...say('1'), span: ['b'] }, { ...say('2'), span: ['b'] }]));
    slide(0, 20);
    expect(shrunk).toBe(drawn());
  });

  it('keeps the way of a vector and a plane that is half there when the student turns the picture', () => {
    open(Space, space([{ ...say('1'), span: ['a'] }, { ...say('2'), span: ['a', 'b'], at: [[3, 0, 0], [0, 3, 3]] }]));
    slide(0, 10);
    const before = drawn();
    expect(before).toContain('stroke-dasharray');
    slide(1, 331);
    slide(1, 330);
    expect(drawn()).toBe(before);
  });

  it('knows an eigenvector again after the power method', () => {
    open(Eigen, { ...STORY, vector: [1, 1], power: true });
    press('Multiply v by A and scale');
    expect(sentence()).toContain('You have changed the figure');
    slide(0, 40);
    expect(heard()).toContain('eigenvalue');
  });

  it.each<[string, unknown, object, () => unknown, string]>([
    ['the matrix of singular', Singular, { type: 'singular', matrix: [[1, 2], [-2, -1]], story: [say('a'), { ...say('b'), direction: [1, 1] }] }, () => slide(1, 2), '|Ax| = 3'],
    ['the line of projection', Projection, { type: 'projection', vector: [3, 4], onto: [[2, 1]], story: [say('a'), { ...say('b'), drop: true }] }, () => (point('pointerdown', 0, 0, 1), point('pointermove', 30, -40, 1)), 'p = (4, 2)'],
    ['the vectors of transform', Matrix, { type: 'transform', matrix: [[1, 0], [0, 1]], vectors: [[2, 1]], story: [say('a'), { ...say('b'), matrix: [[2, 0], [0, 1]] }] }, () => key('ArrowRight'), '(2, 1) → (4, 1)'],
  ])('brings back %s', (_name, widget, raw, change, end) => {
    open(widget, raw);
    slide(0, 20);
    const shown = document.querySelector('output')?.textContent;
    expect(shown).toContain(end);
    change();
    expect(sentence()).toContain('You have changed the figure');
    expect(document.querySelector('output')?.textContent).not.toBe(shown);
    slide(0, 19);
    slide(0, 20);
    expect(document.querySelector('output')?.textContent).toBe(shown);
  });

  it('stops the turning picture, and ends with the view that the step names', () => {
    open(Projection, { type: 'projection', vector: [3, 4.5, 6], onto: [[2, 2, -1], [1, 0, 2]], range: 9, story: [say('a'), { ...say('b'), degrees: 40 }] });
    press('Turn the picture around');
    expect(frames.size).toBe(1);
    label('Next step');
    expect(frames.size).toBe(0);
    label('Next step');
    whole();
    expect(frames.size).toBe(0);
    expect(document.querySelectorAll('input')[1]?.value).toBe('40');
  });

  it('stops when the figure leaves the page', () => {
    open(Eigen, STORY);
    label('Play');
    act(() => root.render(null));
    expect(frames.size).toBe(0);
  });

  it.each<[string, unknown, object, string, string]>([
    ['combination', Combination, { type: 'combination', vectors: [[2, 1], [1, 2]], weights: [0, 0], story: [say('a'), { ...say('b'), weights: [2, 0] }, { ...say('c'), weights: [2, -1] }] }, '= (0, 0).', '= (3, 0).'],
    ['transform', Matrix, { type: 'transform', matrix: [[1, 0], [0, 1]], story: [say('a'), { ...say('b'), matrix: [[2, 1], [0, 1]] }, { ...say('c'), matrix: [[1, -1], [-2, 2]] }] }, 'Determinant: 1.', 'Determinant: 0.'],
    ['projection', Projection, { type: 'projection', vector: [3, 4], onto: [[2, 1]], story: [say('a'), say('b'), { ...say('c'), drop: true }] }, 'b = (3, 4)', 'p = (4, 2)'],
    ['singular', Singular, { type: 'singular', matrix: [[1, 2], [-2, -1]], story: [say('a'), { ...say('b'), apply: true }, { ...say('c'), direction: [1, 1] }] }, 'x = (1, 0)', '|Ax| = 3'],
  ])('works for %s: the first step, and the exact end', (_name, widget, raw, first, end) => {
    open(widget, raw);
    expect(document.querySelector('output')?.textContent).toContain(first);
    slide(0, 30);
    slide(0, 40);
    expect(document.querySelector('output')?.textContent).toContain(end);
  });
});

describe('the numbers of a matrix', () => {
  const formula = () => document.querySelector('.qm-widget-sides > div:last-child')?.textContent ?? '';
  it('have ≈ before them only when they are rounded', () => {
    open(Matrix, { type: 'transform', matrix: [[1, 0], [0, 1]], story: [{ say: { en: 'a', sv: 'a' } }, { say: { en: 'b', sv: 'b' }, matrix: [[1, 0.12345], [0, 1]] }] });
    expect(formula()).toContain('=');
    expect(formula()).not.toContain('≈');
    slide(0, 20);
    expect(formula()).toContain('≈');
  });
});

it('leaves no empty place where controls would be', () => {
  open(Matrix, { type: 'transform', matrix: [[1, 0], [0, 1]], fixedMatrix: true });
  expect(document.querySelectorAll('.qm-widget-sides > div')).toHaveLength(2);
});

it('calls a matrix in the grid of a basis M', () => {
  open(Matrix, { type: 'transform', matrix: [[1, 0], [0, 1]], basis: [[1, 1], [-1, 1]] });
  expect(document.querySelector('.qm-widget-plane')?.textContent).toContain('Mv₁');
});

it('promises the paths of other starts and a start to move only where they are', () => {
  const intro = () => document.querySelector('figure > p')?.textContent;
  open(Orbit, { type: 'orbit', matrix: [[0.9, 0.8], [0.2, 0.9]], start: [1, 1] });
  expect(intro()).toMatch(/thin curves.*Move x₀/);
  act(() => root.unmount());
  open(Orbit, { type: 'orbit', matrix: [[-2, 0], [0, 0.5]], start: [1, 1], fixedVectors: true });
  expect(intro()).not.toMatch(/thin curves|Move x₀/);
});

describe('points', () => {
  const output = () => document.querySelector('output')?.textContent ?? '';
  it('let the centers go to the centroids, one step of the algorithm at a time', () => {
    open(Data, { type: 'data', points: [[-2, 1], [1, 1], [1, 2], [3, 2]], centers: [[1, 1], [1, 2]] });
    expect(output()).toContain('C₁: v₁, v₂ · C₂: v₃, v₄');
    const press = () => act(() => document.querySelector<HTMLButtonElement>('.qm-button')?.click());
    press();
    expect(output()).toContain('c₁ = (-0.5, 1), c₂ = (2, 2)');
    expect(output()).toContain('C₁: v₁ · C₂: v₂, v₃, v₄');
  });

  it('that have dropped onto the line stay there when the student turns it', () => {
    const steps = [{ say: { en: 'a', sv: 'a' } }, { say: { en: 'b', sv: 'b' }, drop: true }];
    open(Data, { type: 'data', points: [[2, 1], [-2, -1]], degrees: 0, story: steps });
    const heights = () => Array.from(document.querySelectorAll('.qm-widget-plane circle[r="8"]')).map((dot) => Math.abs(Number(dot.getAttribute('cy'))));
    expect(Math.max(...heights())).toBeGreaterThan(1);
    slide(0, 20);
    slide(1, 180);
    expect(Math.max(...heights())).toBeCloseTo(0, 6);
  });
});

it('puts a term of a matrix back when k is moved', () => {
  open(Rank, { type: 'rank', values: [4, 2], left: [[1, 0], [0, 1]], right: [[1, 0], [0, 1]] });
  slide(0, 2);
  expect(document.querySelector('output')?.textContent).toContain('Nothing is missing.');
  slide(0, 0);
  expect(document.querySelector('output')?.textContent).toContain('still missing: 4.');
});

describe('the moving figures of the book', () => {
  const figures = (JSON.parse(readFileSync(new URL('../../../apps/web/public/content/books/austin-linear-algebra/2026-12-28/interactive.json', import.meta.url), 'utf8')) as { figures: { after: string; widget: { type: string; story?: unknown[] } }[] }).figures;
  const COMPONENTS: Record<string, unknown> = { combination: Combination, data: Data, eigen: Eigen, network: Network, orbit: Orbit, pose: Pose, projection: Projection, rank: Rank, rows: Rows, shift: Shift, singular: Singular, space: Space, transform: Matrix };
  /** What the figure says at each step: the numbers that the book has beside it. */
  const SAYS: Record<string, string[]> = {
    'fig-eigen-intro-2': ['v = (1, 0)', 'Av = (1, 2)', 'Av = (3, 3)', 'eigenvalue 3', 'Av = (1, -1)', 'eigenvalue -1'],
    'sec-eigen-find-4-6': ['= -3.', '= -3.', '= 0.', '= -3.', '= 0.'],
    'fig-eigen-diag-A': ['v₁ = (1, 1) → (1, 1), v₂ = (-1, 1) → (-1, 1)', 'v₁ = (1, 1) → (3, 3), v₂ = (-1, 1) → (-1, 1)', 'v₁ = (1, 1) → (3, 3), v₂ = (-1, 1) → (1, -1)'],
    'sec-dynamical-4-14': ['x₀ = (2, 3)', 'x₁ = (4.2, 3.1)', 'x₃ = (8.538, 4.519)', 'x₆ ≈ (19.276, 9.669)', 'x₀ = (-10, 10)', 'x₅ ≈ (18.096, 9.517)'],
    'fig-eigen-3d-saddle': ['x₀ = (4, 3, 1)', 'x₄ ≈ (0.518, 1.229, 1.464)', 'x₁₆', 'x₁₆'],
    'fig-eigen-3d-spiral': ['x₀ = (4, 1, 0.5)', 'x₈', 'x₂₂'],
    'sec-stochastic-4-3': ['P: 1000 · Q: 0', 'P: 800 · Q: 200', 'P: 720 · Q: 280', 'almost nothing'],
    'sec-stochastic-4-13': ['P: 0.4 · Q: 0.3 · R: 0.3', 'P: 0.3 · Q: 0.4 · R: 0.3', 'P: 0.212 · Q: 0.416 · R: 0.372', 'P: ≈ 0.2 · Q: ≈ 0.4 · R: ≈ 0.4'],
    'subsec-google-7': ['1: 1 · 2: 0 · 3: 0', '1: 0 · 2: 0.5 · 3: 0.5', '1: 0.75 · 2: 0.25 · 3: 0', '1: ≈ 0.444 · 2: ≈ 0.333 · 3: ≈ 0.222'],
    'fig-google-reducible-box': ['1: 0.125', '1: 0 · 2: ≈ 0.188 · 3: 0.0625', '1: 0', '1: 0'],
  };
  const PLACES = 'Pivot positions: row 1 column 1, row 2 column 2, row 3 column 4.';
  Object.assign(SAYS, {
    'fig-three-planes': ['P₁: z = 0', 'share a line', 'one solution: (1, 1, 0)', 'P₃: x − y + z = 2', 'no solution'],
    'sec-finding-solutions-3-7': ['x + 2y = 1 2x + 3y = 3', 'x + 2y = 1 −y = 1', 'x + 2y = 1 y = −1', 'x = 3 y = −1'],
    'sec-finding-solutions-3-9': ['x + 2y = 4 2x + y − 3z = 11 −3x − 2y + z = −10', '−3y − 3z = 3', '4y + z = 2', 'y + z = −1', '−3z = 6', 'z = −2', 'x + 2y = 4 y = 1 z = −2', 'x = 2 y = 1 z = −2'],
    'thm-pivot-inconsistency': ['Row 1: 2, 4, 6, −1. Row 2: −3, 1, 5, 0. Row 3: 1, 3, 5, 1.', 'Row 1: 1, 3, 5, 1. Row 2: −3, 1, 5, 0. Row 3: 2, 4, 6, −1.', 'Row 2: 0, 10, 20, 3.', 'Row 3: 0, −2, −4, −3.', 'Row 2: 0, 1, 2, 3/10.', 'Row 3: 0, 0, 0, −12/5.', 'Row 3: 0, 0, 0, 1.', 'Row 2: 0, 1, 2, 0.', 'Row 1: 1, 3, 5, 0.', 'Row 1: 1, 0, −1, 0.', PLACES],
    'sec-vectors-lin-combs-4-5': ['(2, 1)', '(4, 2)', '(5, 4)', '(-1, 1)'],
    'sec-matrices-lin-combs-4-3': ['v₁ = (−2, 0, 3), v₂ = (3, 2, 1)', 'Ax = 2v₁ = (−4, 0, 6)', 'Ax = 2v₁ + 3v₂ = (5, 6, 9)', 'Ax = 2v₁ + 3v₂ = (5, 6, 9)'],
    'sec-matrices-lin-combs-6-10': ['', '', ''],
    'sec-span-5-6.1': ['a line', 'a plane', 'the whole space', 's = v₁ + v₂ + v₃ = (1, 4, 0)'],
    'figure-span-plane': ['a plane', 'a plane', 's = −2w₁ − w₂ = (−5, −5, 1)', 'a plane', 'the whole space'],
    'sec-linear-trans-5-7': ['(-2, -1) → (-2, -1)', '(-2, -1) → (1, -2)', '(-2, -1) → (2, 1)'],
    'sec-transforms-geom-4-11': ['', '', ''],
    'sec-transforms-geom-4-13': ['(2, 1) → (2, 1)', '(2, 1) → (-1, 2)', '(2, 1) → (2, -1)', '(2, 1) → (2, 1)', '(2, 1) → (1, 2)', '(2, 1) → (-2, 1)'],
    'sec-transforms-geom-5-11': ['feet: (0, 0). Middle of the head: (0, 2)', '(2, 1). Middle of the head: (2, 3)', '(0, 0). Middle of the head: (-2, 0)', 'head: (0, -2)', 'head: (0, 2)', 'head: (0, 2)', 'feet: (0, -4). Middle of the head: (0, 0)', 'head: (2, 0.5)'],
  });
  Object.assign(SAYS, {
    'subsec-invertible-matrices-6': ['(3, 1) → (3, 1)', '(3, 1) → (-1, 3)', '(3, 1) → (3, 1)', '(3, 1) → (1, -3)', '(3, 1) → (3, 1)'],
    'example-inverse-augment-I': ['Row 1: 1, 2, 1, 0. Row 2: 1, 1, 0, 1.', 'Row 2: 0, −1, −1, 1.', 'Row 2: 0, 1, 1, −1.', 'Row 1: 1, 0, −1, 2. Row 2: 0, 1, 1, −1.'],
    'sec-bases-5-3': ['(0, 0)', '(4, 2)', '(1, -4)'],
    'proposition-coordinate-transform': ['(2, -3) → (2, -3)', '(2, -3) → (1, -4)', '(2, -3) → (2, -3)'],
    'sec-determinants-4-4': ['v₁ = (2, 1), v₂ = (1, 2). Determinant: 3.', 'v₂ = (2, 1). Determinant: 0.', 'v₂ = (1, -1). Determinant: -3.'],
    'fig-parallelogram-f': ['v₂ = (0, 3). Determinant: 6.', 'v₂ = (2, 3). Determinant: 6.'],
    'example-col-basis': ['a plane', 's = −2v₁ + v₂ = (−4, 7, −1)', 's = −2v₂ = (0, 2, 2)', 'a plane'],
    'sec-subspaces-6-3': ['P₁: x + 3y − z = 0', 'P₂: −2x − 4z = 0 The planes share a line', 'P₃: x + 2y = 0 The planes share a line'],
    'subsec-partial-pivot-16.2': ['Row 3: −3, 2, 3, −2.', 'Row 1: −3, 2, 3, −2. Row 2: 1, −3, −2, 1. Row 3: 2, 1, 2, 3.', 'Row 2: 0, −7/3, −1, 1/3.', 'Row 3: 0, 7/3, 4, 5/3.', 'Row 3: 0, 0, 3, 2.'],
    'example-LU': ['2x₁ − 3x₂ + x₃ = 8', '−x₂ + 2x₃ = 3', 'x₂ + x₃ = 0', '2x₁ − 3x₂ + x₃ = 8 −x₂ + 2x₃ = 3 3x₃ = 3', 'x₃ = 1', '−x₂ = 1', 'x₂ = −1', '2x₁ − 3x₂ = 7', '2x₁ = 4', 'x₁ = 2 x₂ = −1 x₃ = 1'],
    'sec-power-method-4-4': ['v = (1, 0)', 'Av = (2, 1)', 'v = (1, 0.5)', 'Av = (2.5, 2)', 'v = (1, 0.8)', 'Av = (2.8, 2.6)'],
  });
  const stories = figures.filter(({ widget }) => widget.story);

  Object.assign(SAYS, {
    'fig-similar-vectors': ['v · w = 11 Angle between them: ≈ 15°', 'v · w = 0 The vectors are orthogonal.', 'v · w = -3 Angle between them: ≈ 105°'],
    'sec-dot-product-5-11': ['c₁ = (1, 2), c₂ = (3, 2).', 'C₁: v₁, v₂, v₃ · C₂: v₄ Mean of the squared distances: 2.75.', 'c₁ ≈ (0, 1.333), c₂ = (3, 2). C₁: v₁, v₂, v₃ · C₂: v₄ Mean of the squared distances: ≈ 1.667.', 'squared distances: ≈ 1.667.'],
    'example-orthog-comp-line': ['v = (1, −2, 3).', 'complement is a plane', 'a = (2, 1, 0), b = (−3, 0, 1). The orthogonal complement is a plane', 'complement is a plane'],
    'sec-orthogonal-bases-5-9': ['b = (3, 4)', 'b̂ = (4, 2), b − b̂ = (-1, 2)', 'b = (4.5, 1), b̂ = (4, 2)', 'b̂ = (-2, -1)'],
    'sec-orthogonal-bases-5-10': ['b = (3, 4.5, 6)', 'b̂ = (5, 2, 5), b − b̂ = (-2, 2.5, 1)', 'b̂ = (5, 2, 5)'],
    'example-gram-schmidt': ['w₁ = (2, −1, 2).', 'w₂ = (−3, 3, 0)', 'w₂ = (−1, 2, 2)', 'w₂ = (−1, 2, 2)', 'w₃ = (−2, 7, 1)', 'w₁ = (2, −1, 2), w₂ = (−1, 2, 2), w₃ = (2, 2, −1)', 'w₃ = (2, 2, −1)'],
    'fig-least-squares-def': ['squares: 14.', 'squares: 5.', 'squares: 3.2. No other line has a smaller sum.'],
    'fig-diag-factors': ['', '(1, 0) → (0.707, -0.707)', '(1, 0) → (2.121, 0.707)', 'e₁ = (1, 0) → (1, 2), e₂ = (0, 1) → (2, 1)'],
    'prop-variance-additivity': ['along it: 5. Across it: 2.5. Total: 7.5.', 'along it: ≈ 6.545. Across it: ≈ 0.955. Total: 7.5.', 'along it: ≈ 0.955. Across it: ≈ 6.545. Total: 7.5.'],
    'fig-quad-project': ['along it: ≈ 4.667', 'along it: 9. Across it: ≈ 0.333. Total: ≈ 9.333.', 'along it: ≈ 0.333. Across it: 9.'],
    'sec-pca-4-7': ['keeps 50%', 'keeps ≈ 96.4%', 'keeps ≈ 96.4%', 'keeps 50%'],
    'sec-svd-intro-4-8': ['', 'e₁ = (1, 0) → (0, 1), e₂ = (0, 1) → (1, 0)', 'e₂ = (0, 1) → (2.828, 0)', 'e₁ = (1, 0) → (1, -1), e₂ = (0, 1) → (2, 2)'],
    'sec-svd-uses-5-7': ['A₀ = 0 The largest number still missing: 72.', 'missing: 32.', 'A₂ = σ₁u₁v₁ᵀ + σ₂u₂v₂ᵀ The largest number still missing: 12.', 'missing: 2.', 'Nothing is missing.'],
  });

  it('are all written down here', () => expect(stories.map(({ after }) => after).sort()).toEqual(Object.keys(SAYS).sort()));

  it.each(stories.map(({ after, widget }) => [after, widget] as const))('%s says the numbers of the book at each step', (after, widget) => {
    open(COMPONENTS[widget.type], widget);
    const place = () => Array.from(document.querySelectorAll('input')).findIndex((input) => input.getAttribute('aria-label') === 'Place in the explanation');
    const said = (widget.story ?? []).map((_, i) => {
      if (i > 0) slide(place(), 20 * i - 7);
      if (i > 0) slide(place(), 20 * i);
      return (document.querySelector('output')?.textContent ?? '').replaceAll('\u00a0', ' ').replaceAll('\n', ' ');
    });
    SAYS[after]?.forEach((text, i) => expect(said[i]).toContain(text));
    expect(SAYS[after]).toHaveLength(said.length);
  });

  it.each(stories.map(({ after, widget }) => [after, widget] as const))('%s moves on the way to every step that changes it', (_after, widget) => {
    open(COMPONENTS[widget.type], widget);
    const place = Array.from(document.querySelectorAll('input')).findIndex((input) => input.getAttribute('aria-label') === 'Place in the explanation');
    const seen = (at: number) => (slide(place, at), Array.from(document.querySelectorAll('figure svg, .qm-widget-rows')).map((e) => e.innerHTML + e.getAttribute('style')).join());
    const keys = ((widget.story ?? []) as Record<string, unknown>[]).map((step) => ({ ...step, say: undefined }) as Record<string, unknown>);
    let state: Record<string, unknown> = {};
    keys.forEach((key, i) => {
      const changes = Object.entries(key).some(([name, value]) => value !== undefined && JSON.stringify(state[name] ?? (widget as unknown as Record<string, unknown>)[name]) !== JSON.stringify(value));
      state = { ...state, ...key, apply: undefined, drop: undefined };
      if (i === 0 || !changes) return;
      const [start, half, end] = [20 * i - 20, 20 * i - 10, 20 * i].map(seen);
      expect(half, `step ${i + 1}: halfway and the start`).not.toBe(start);
      expect(half, `step ${i + 1}: halfway and the end`).not.toBe(end);
    });
  });

  it('shows the matrices that have no words of their own', () => {
    const shown = (after: string, step: number) => {
      open(Matrix, figures.find((one) => one.after === after)?.widget);
      slide(0, 20 * step);
      const text = document.querySelector('annotation')?.textContent ?? '';
      act(() => root.unmount());
      return text.replaceAll(' ', '');
    };
    expect(shown('sec-matrices-lin-combs-6-10', 2)).toContain('0&0\\\\0&0');
    expect(shown('sec-transforms-geom-4-11', 1)).toContain('0.707&-0.707\\\\0.707&0.707');
  });

  it('draws the lines where the three planes meet, and a dot where all do', () => {
    const planes = figures.find(({ after }) => after === 'fig-three-planes')?.widget;
    open(Space, planes);
    const marks = (step: number) => (slide(0, 20 * step), [document.querySelectorAll('.qm-widget-plane circle[r="8"]').length, document.querySelectorAll('.qm-widget-plane polyline[stroke-width="2.5"]').length]);
    expect([marks(1), marks(2), marks(4)]).toEqual([[0, 1], [1, 3], [0, 3]]);
  });

  it('keeps every row, weight and hidden vector when the student takes over', () => {
    const find = (one: string) => figures.find(({ after }) => after === one)?.widget;
    open(Space, find('figure-span-plane'));
    slide(0, 40);
    const before = document.querySelector('output')?.textContent;
    slide(1, 100);
    expect(document.querySelector('output')?.textContent).toBe(before);
    expect(before).toContain('−2w₁ − w₂');
  });

  it('shrinks Av to the new v in the power method, and shows the next Av only after the next step', () => {
    const power = figures.find(({ after }) => after === 'sec-power-method-4-4')?.widget;
    open(Eigen, power);
    const place = Array.from(document.querySelectorAll('input')).findIndex((input) => input.getAttribute('aria-label') === 'Place in the explanation');
    const text = () => document.querySelector('output')?.textContent ?? '';
    slide(place, 30);
    expect(text()).toContain('v = (1, 0), Av = (2, 1)');
    slide(place, 40);
    expect(text()).toContain('v = (1, 0.5)');
    expect(text()).not.toContain('Av');
  });

  it.each(stories.filter(({ widget }) => ['orbit', 'network', 'shift', 'space', 'pose', 'data', 'rank'].includes(widget.type) || 'names' in widget && (widget.names as string[]).length === 2).filter(({ widget }) => !('centers' in widget)).map(({ after, widget }) => [after, widget] as const))('%s brings its own numbers back after a change', (_after, widget) => {
    open(COMPONENTS[widget.type], widget);
    slide(0, 20);
    const shown = document.querySelector('output')?.textContent;
    slide(1, 2);
    expect(document.querySelector('.qm-widget-story p')?.textContent).toContain('You have changed the figure');
    slide(0, 19);
    slide(0, 20);
    expect(document.querySelector('output')?.textContent).toBe(shown);
  });
});
