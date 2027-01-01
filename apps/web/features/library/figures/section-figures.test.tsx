// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Locale } from '../../../i18n/config';
import { testBook, testSections } from '../test-book';
import { Figures } from './section-figures';

const EIGEN = { type: 'eigen', matrix: [[1, 2], [2, 1]] };
const section = testSections.find((s) => s.id === 'sec-vectors');
if (!section) throw new Error('the made-up book has no sec-vectors');
vi.setConfig({ testTimeout: 30_000 });
let root: Root;
let text: HTMLElement;
let file: unknown;
let near: (() => void)[];

const open = async (figures: unknown, locale: Locale = 'en') => {
  file = figures;
  await act(async () => root.render(<Figures locale={locale} book={testBook} section={section} text={text} />));
  await act(async () => undefined);
};
const hosts = () => [...text.querySelectorAll<HTMLElement>('.qm-book-figure')];
const scrollNear = async (ready: () => boolean) => {
  await act(async () => near.forEach((see) => see()));
  await vi.waitFor(async () => {
    await act(async () => undefined);
    expect(ready()).toBe(true);
  }, 20_000);
};

// Under load the first import takes seconds.
beforeAll(() => import('./widget'), 60_000);
beforeEach(() => {
  near = [];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', async () => (file === undefined ? new Response('', { status: 404 }) : Response.json(file)));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
        near.push(() => seen([{ isIntersecting: true }]));
      }
      observe() {}
      disconnect() {}
    },
  );
  text = Object.assign(document.createElement('div'), { innerHTML: section.html });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  document.body.append(text);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('stands between the blocks, changes no node of the text, and loads the widget near the screen', async () => {
  const nodes = [...text.querySelectorAll('*')];
  await open({ figures: [{ after: 'fig-1', widget: EIGEN }, { after: 'p1', widget: EIGEN }, { after: 'gone', widget: EIGEN }] });
  expect(hosts().map((h) => [h.previousElementSibling?.id, h.closest('[data-block]'), h.textContent])).toEqual([
    ['p1', null, 'Interactive figure by Formla, with the numbers from the text around it.'],
    ['fig-1', null, 'Interactive figure by Formla, based on Figure 1.1.5.'],
  ]);
  expect(text.querySelector('.qm-widget')).toBeNull();
  expect(hosts().map((h) => h.style.overflowAnchor)).toEqual(['none', 'none']);
  expect(nodes.filter((n) => n.isConnected)).toEqual([...text.querySelectorAll('*')].filter((n) => !n.closest('.qm-book-figure')));
  await scrollNear(() => text.querySelectorAll('.qm-book-figure [role="slider"]').length === 2);
  expect(hosts().map((h) => h.textContent?.startsWith('Interactive figure by Formla'))).toEqual([true, true]);
  await vi.waitFor(() => expect(hosts().map((h) => h.style.overflowAnchor)).toEqual(['', '']));
  await act(async () => root.render(null));
  expect([...text.querySelectorAll('*')]).toEqual(nodes);
});

it.each([['the kept place', () => undefined, '900px'], ['not once the student has scrolled', () => window.dispatchEvent(new Event('wheel')), '']])('goes back into a figure that comes late: %s', async (_, meanwhile, height) => {
  let arrive = () => {};
  const late = new Promise<void>((resolve) => (arrive = resolve));
  vi.stubGlobal('fetch', async () => (await late, Response.json({ figures: [{ after: 'fig-1', widget: EIGEN }] })));
  history.replaceState({ qmPlace: { id: 'formla-fig-1', offset: -600, height: 900 } }, '');
  await open(undefined);
  // The reader goes to the part in the address, and keeps that.
  history.replaceState({ qmPlace: { id: 'p1', offset: 16, height: 0 } }, '');
  meanwhile();
  await act(async () => arrive());
  await vi.waitFor(() => expect(hosts()).toHaveLength(1));
  expect(hosts()[0]?.style.minHeight).toBe(height);
  history.replaceState(null, '');
});

it('puts the text back once when the figures come, and leaves every later scroll alone', async () => {
  const frames: (() => void)[] = [];
  vi.stubGlobal('requestAnimationFrame', (frame: () => void) => frames.push(frame));
  let y = 0;
  const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation((_, by) => void (y += Number(by)));
  // Every block is 100 high, and the one after the figure is read.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const before = [...text.querySelectorAll('.qm-book-figure')].filter((h) => h.compareDocumentPosition(this) & Node.DOCUMENT_POSITION_FOLLOWING).length;
    const top = (this.id === 'fig-1' ? 100 : -500) + 700 * before - y;
    return new DOMRect(0, top, 300, 100);
  });
  await open({ figures: [{ after: 'p1', widget: EIGEN }] });
  expect(scrollBy.mock.calls).toEqual([[0, 700]]);
  y += 900;
  for (let i = 0; i < 5; i++) frames.splice(0).forEach((frame) => frame());
  expect(y).toBe(1600);
});

it('speaks the language of the page, not of the book', async () => {
  await open({ figures: [{ after: 'fig-1', widget: EIGEN }] }, 'sv');
  expect(hosts().map((h) => [h.lang, h.textContent])).toEqual([['sv', 'Interaktiv figur av Formla, baserad på figur 1.1.5.']]);
});

it('leaves out a figure that it does not understand, with its label', async () => {
  vi.spyOn(console, 'error').mockReturnValue(undefined);
  await open({ figures: [{ after: 'fig-1', widget: { type: 'later' } }, { after: 'p1', widget: EIGEN }] });
  await scrollNear(() => hosts().some((h) => h.hidden) && text.querySelector('[role="slider"]') !== null);
  expect(hosts().map((h) => [h.hidden, h.textContent === ''])).toEqual([[false, false], [true, true]]);
});

it.each([['missing', undefined], ['of another form', { figures: [{ after: 'a b' }] }]])('leaves the text alone when the file is %s', async (_, figures) => {
  await open(figures);
  expect(text.innerHTML).toBe(Object.assign(document.createElement('div'), { innerHTML: section.html }).innerHTML);
});
