import { createRequire } from 'node:module';
import { act, createElement, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RenderLocale } from '../src/messages.js';
import Eigen from '../src/widgets/eigen.js';
import Matrix from '../src/widgets/matrix.js';
import Projection from '../src/widgets/projection.js';
import { parseWidget } from '../src/widgets/registry.js';

// The student app's own packages, so that this one needs no further dependency.
const require = createRequire(new URL('../../../apps/web/package.json', import.meta.url));
interface Page {
  document: Document;
  KeyboardEvent: typeof KeyboardEvent;
  Event: typeof Event;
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
const press = (name: string) =>
  act(() => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === name)?.dispatchEvent(new window.Event('click', { bubbles: true })));
const button = () => document.querySelector('button')?.textContent;
const heard = () => document.querySelector('.qm-widget-said')?.textContent ?? '';
const vector = () => document.querySelector('[role=slider]')?.getAttribute('aria-valuetext');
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
    expect(vector()).toBe('v = (1.932, 0.518)');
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
