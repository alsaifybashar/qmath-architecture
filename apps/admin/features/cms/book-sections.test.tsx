// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const searchBooks = vi.hoisted(() => vi.fn());
vi.mock('./actions', () => ({ searchBooks }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': 'en' }) }));
const { BookSections } = await import('./book-sections');
const { cmsMessages } = await import('./messages');
const m = (await cmsMessages()).books;

const section = (n: number) => ({ bookId: 'b', sectionId: `s${n}`, title: `1.${n} Title`, place: 'Book: 1 Chapter', lang: 'en' });
let root: Root;
const show = (saved: number[]) => act(async () => root.render(<BookSections m={m} saved={saved.map((n) => ({ ...section(n), missing: false }))} />));
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement;
const press = (name: string) => act(async () => button(name).click());
const sent = () => [...document.querySelectorAll<HTMLInputElement>('input[name=bookSection]')].map((i) => i.value);
const status = () => document.querySelector('[role=status]')?.textContent?.trim();
const search = async (query: string) => {
  const input = document.querySelector('input[type=search]') as HTMLInputElement;
  input.value = query;
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  await act(async () => void input.dispatchEvent(event));
  return event;
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('searches with Enter without saving the topic, and adds a section once', async () => {
  searchBooks.mockResolvedValue([{ ...section(1), terms: ['span'] }]);
  await show([]);
  expect((await search(' span ')).defaultPrevented).toBe(true);
  expect(searchBooks).toHaveBeenLastCalledWith('span');
  expect(status()).toBe(`${m.found} 1.`);
  await press(`${m.add}: 1.1 Title`);
  expect(sent()).toEqual(['b/s1']);
  await press(`${m.added}: 1.1 Title`);
  expect(sent()).toEqual(['b/s1']);
});

it('takes no sixth section until one is removed, and keeps the focus in the form', async () => {
  searchBooks.mockResolvedValue([{ ...section(6), terms: [] }]);
  await show([1, 2, 3, 4, 5]);
  await search('x');
  expect(status()).toContain(m.full);
  await press(`${m.add}: 1.6 Title`);
  expect(sent()).toHaveLength(5);
  await press(`${m.remove}: 1.2 Title`);
  expect(document.activeElement).toBe(document.querySelector('input[type=search]'));
  await press(`${m.add}: 1.6 Title`);
  expect(sent()).toEqual(['b/s1', 'b/s3', 'b/s4', 'b/s5', 'b/s6']);
  // What the form showed at first stays, so that the action sees what changed.
  expect(document.querySelector<HTMLInputElement>('input[name=shownBookSections]')?.value).toBe('b/s1 b/s2 b/s3 b/s4 b/s5');
});

it('says when nothing is found and when the search fails', async () => {
  await show([]);
  searchBooks.mockResolvedValue([]);
  await search('zebra');
  expect(status()).toBe(m.none);
  searchBooks.mockRejectedValue(new Error('offline'));
  await search('zebra');
  expect(status()).toBe(m.searchFailed);
});
