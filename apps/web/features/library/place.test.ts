// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { distance, findPlace, followPlace, holdPlace, placeOf } from './place';

/** Each block with its top on the page and its height; the page scrolls by `window.scrollBy`. */
let blocks: Record<string, [top: number, height: number]>;
let scroll: number;
let frames: (() => void)[];
let stop: (() => void) | undefined;
const text = () => document.querySelector<HTMLElement>('.qm-book-text') as HTMLElement;
const topOf = (id: string) => (blocks[id]?.[0] ?? 0) - scroll;
const settle = () => {
  for (let i = 0; i < 100 && frames.length > 0; i += 1) {
    vi.advanceTimersByTime(20);
    for (const f of frames.splice(0)) f();
  }
};
const scrollTo = (y: number) => {
  scroll = y;
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(500);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  document.body.innerHTML = `<div class="qm-reader-bar" style="position: sticky"></div><div class="qm-book-text"><p id="p1" data-block></p><section id="part"><p id="p2" data-block></p><p id="p3" data-block></p></section><p id="p4" data-block></p></div><a id="out" href="#p4">x</a>`;
  blocks = { p1: [100, 300], part: [400, 1000], p2: [400, 900], p3: [1300, 100], p4: [1400, 200] };
  scroll = 0;
  frames = [];
  vi.stubGlobal('innerHeight', 800);
  vi.spyOn(document.querySelector('.qm-reader-bar') as HTMLElement, 'offsetHeight', 'get').mockReturnValue(60);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [top, height] = blocks[this.id] ?? [100, 1500];
    return { top: top - scroll, height, bottom: top - scroll + height } as DOMRect;
  });
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
  vi.spyOn(window, 'scrollBy').mockImplementation(((_: number, y: number) => void (scroll += y)) as typeof window.scrollBy);
  history.replaceState(null, '', '/en/library/b/s');
});
afterEach(() => {
  stop?.();
  stop = undefined;
  settle();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('a bar that scrolls away with the page', () => {
  it('covers nothing, so places count from the top of the screen', () => {
    (document.querySelector('.qm-reader-bar') as HTMLElement).style.position = 'static';
    scroll = 300;
    expect(findPlace(text())).toEqual({ id: 'p2', offset: 100, height: 900 });
    scroll = 0;
    holdPlace({ id: 'p2', offset: 100, height: 900 });
    settle();
    expect(scroll).toBe(300);
  });
});

describe('findPlace', () => {
  it.each([
    ['the start of the page', 0, { id: 'p1', offset: 40, height: 300 }],
    ['the first block that begins on the upper half', 300, { id: 'p2', offset: 40, height: 900 }],
    ['a block that fills the screen', 500, { id: 'p2', offset: -160, height: 900 }],
    ['the last block, below the text', 3000, { id: 'p4', offset: -1660, height: 200 }],
  ])('takes %s', (_name, y, place) => {
    scroll = y;
    expect(findPlace(text())).toEqual(place);
  });
});

describe('a fold', () => {
  beforeEach(() => {
    const fold = document.createElement('details');
    text().querySelector('#p2')?.replaceWith(fold);
    fold.innerHTML = '<summary>Hint</summary><p id="p2" data-block></p>';
  });

  it('that is closed has no place', () => {
    scroll = 600;
    expect(findPlace(text())?.id).toBe('p3');
  });

  it('opens for a place inside it', () => {
    holdPlace({ id: 'p2', offset: 0, height: 900 });
    expect(document.querySelector('details')?.open).toBe(true);
  });
});

describe('distance', () => {
  it('counts from the bar', () => expect(distance({ id: 'a', offset: 40, height: 100 }, { top: 500, height: 200 }, 60)).toBe(400));
  it('keeps the same share of a block hidden when its height changes', () => expect(distance({ id: 'a', offset: -100, height: 200 }, { top: 0, height: 300 }, 0)).toBe(150));
  it('keeps the way below a block', () => expect(distance({ id: 'a', offset: -250, height: 200 }, { top: 0, height: 300 }, 0)).toBe(350));
});

describe('holdPlace', () => {
  it('follows the block while the parts above it get their height', () => {
    scroll = 300;
    const place = findPlace(text());
    if (place) holdPlace(place);
    blocks['p2'] = [900, 900];
    settle();
    expect(topOf('p2')).toBe(100);
    blocks['p2'] = [400, 900];
    expect(frames).toEqual([]);
  });

  it('keeps one place through several presses', () => {
    scroll = 300;
    const place = findPlace(text());
    if (place) holdPlace(place);
    blocks['p2'] = [2000, 900];
    expect(findPlace(text())).toBe(place);
  });

  it.each([
    ['wheel', new Event('wheel'), true],
    ['touch', new Event('touchmove'), true],
    ['an arrow', new KeyboardEvent('keydown', { key: 'ArrowDown' }), true],
    ['Enter on a button', new KeyboardEvent('keydown', { key: 'Enter' }), false],
  ])('leaves the page to the student: %s', (_name, event, ends) => {
    holdPlace({ id: 'p2', offset: 0, height: 900 });
    window.dispatchEvent(event);
    expect(frames.length === 0).toBe(ends);
  });

  it('has the browser draw the box around the block before it measures', () => {
    text().querySelector('#part')?.classList.add('bk-section');
    const box = text().querySelector('#p2') as HTMLElement;
    box.innerHTML = '<p id="deep" data-block></p>';
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      const top = box.style.contentVisibility === 'visible' ? 900 : 560;
      return { top: top - scroll, height: 20, bottom: top - scroll + 20 } as DOMRect;
    });
    holdPlace({ id: 'deep', offset: 0, height: 20 });
    expect(scroll).toBe(840);
  });

  it('does nothing for a block that is gone', () => expect(holdPlace({ id: 'gone', offset: 0, height: 1 })).toBe(false));
});

describe('followPlace', () => {
  const show = vi.fn();
  const follow = () => {
    show.mockClear();
    stop?.();
    stop = followPlace(text(), show);
    settle();
  };

  it('goes to the part of the address the first time, and to the place after a reload', () => {
    follow();
    expect(show).toHaveBeenCalledOnce();
    scrollTo(500);
    expect(placeOf(history.state)?.id).toBe('p2');
    stop?.();
    scroll = 0;
    follow();
    expect(show).not.toHaveBeenCalled();
    expect(scroll).toBe(500);
  });

  it('keeps the place when a link is followed, and returns to it on Back', () => {
    history.replaceState({ __NA: true, tree: 'x' }, '');
    follow();
    scroll = 500;
    document.getElementById('out')?.addEventListener('click', (e) => e.preventDefault());
    document.getElementById('out')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const state = history.state as object;
    expect(state).toMatchObject({ __NA: true, tree: 'x', qmPlace: { id: 'p2' } });
    // The new entry has no state; a place in it also needs the fields of Next.js.
    history.pushState(null, '', '#p4');
    scrollTo(1300);
    vi.advanceTimersByTime(1000);
    expect(history.state).toMatchObject({ __NA: true, tree: 'x', qmPlace: { id: 'p4' } });
    history.replaceState(state, '', '/en/library/b/s');
    window.dispatchEvent(new PopStateEvent('popstate', { state }));
    show.mockClear();
    window.dispatchEvent(new Event('hashchange'));
    settle();
    expect(scroll).toBe(500);
    expect(show).not.toHaveBeenCalled();
    expect(document.activeElement?.id).toBe('p2');
  });

  it('goes to the part that a link inside the section names', () => {
    follow();
    show.mockClear();
    window.dispatchEvent(new Event('hashchange'));
    expect(show).toHaveBeenCalledOnce();
  });

  it('writes at most once a second while the student scrolls, and once more when the page goes', () => {
    follow();
    const write = vi.spyOn(history, 'replaceState');
    for (let i = 0; i < 60; i += 1) scrollTo(i * 10);
    expect(write.mock.calls.length).toBeGreaterThan(10);
    expect(write.mock.calls.length).toBeLessThanOrEqual(31);
    write.mockClear();
    scroll = 500;
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('pagehide'));
    expect(write).toHaveBeenCalledOnce();
    expect(placeOf(history.state)?.offset).toBe(-160);
  });

  it('refuses a state that is not a place', () => {
    for (const state of [null, {}, { qmPlace: { id: 'p1' } }, { qmPlace: { id: 'p1', offset: null, height: 1 } }]) expect(placeOf(state)).toBeUndefined();
  });
});
