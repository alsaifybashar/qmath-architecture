// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelAt } from './island-growth';
import { Play } from './play';
import { glideAt } from './slope-explorer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let see: (seen: boolean) => void;

beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
      see = (isIntersecting) => cb([{ isIntersecting }]);
    }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const less = (matches: boolean) => vi.stubGlobal('matchMedia', () => ({ matches }));
const state = () => (host.firstElementChild as HTMLElement).dataset.play;

describe('Play', () => {
  it('waits, then plays when it is seen', () => {
    less(false);
    act(() => root.render(<Play>x</Play>));
    see(false);
    expect(state()).toBe('wait');
    see(true);
    expect(state()).toBe('go');
  });

  it('leaves the finished drawing alone with reduced motion', () => {
    less(true);
    act(() => root.render(<Play>x</Play>));
    expect(state()).toBeUndefined();
  });
});

it('grows the island from the first to the last level as it moves up the screen', () => {
  expect([900, 800, 500, 200, -500].map((top) => levelAt(top, 1000))).toEqual([1, 1, 5, 7, 7]);
});

it('ends the glide where it began, inside the range', () => {
  expect(glideAt(0)).toBe(1);
  expect(glideAt(0.5)).toBeCloseTo(-1.5);
  expect(glideAt(1)).toBeCloseTo(1);
});
