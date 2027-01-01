import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchBook } from '../src/fetch.js';
import { config, pages } from './page.js';

vi.mock('node:timers/promises', () => ({ setTimeout: () => Promise.resolve() }));

let folder = '';
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'library-'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(folder, { recursive: true });
});

/** Fetches the book with this section and XML into `cache` in the folder. */
const fetched = async (content: string, xml: string) => {
  const page = pages(content);
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(new Response(url.endsWith('.html') ? page(/([\w-]+)\.html$/.exec(url)?.[1] ?? '') : url.endsWith('book.xml') ? xml : '<x/>')));
  await fetchBook(config, join(folder, 'cache'));
};

it('saves the pages, with those of the chapters, the images and the source', async () => {
  await fetched('<img src="external/a.jpg">', '<book><xi:include href="./a/../part.xml"/></book>');
  for (const path of ['pages/index.html', 'pages/chap1.html', 'pages/sec-a.html', 'files/external/a.jpg', 'source/part.xml']) expect(existsSync(join(folder, 'cache', path)), path).toBe(true);
});

it.each([
  ['an image', '<img src="external/../../../out.jpg">', '<book/>'],
  ['a part of the source', '', '<book><xi:include href="../../out.xml"/></book>'],
])('refuses %s outside the folder', async (_, content, xml) => {
  await expect(fetched(content, xml)).rejects.toThrow('leads out of the folder');
  expect(existsSync(join(folder, 'out.jpg')) || existsSync(join(folder, 'out.xml'))).toBe(false);
});
