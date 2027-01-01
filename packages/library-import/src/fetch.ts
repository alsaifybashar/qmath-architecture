import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import type { Config } from './config.js';
import { readContents } from './convert.js';

/** A path from a page or the source. It becomes a path in the cache, so it may not lead out of its folder. */
function inside(path: string): string {
  if (path.split(/[\\/]/).includes('..')) throw new Error(`The path ${path} leads out of the folder`);
  return path;
}

/** Paths of the drawings, their descriptions and the pictures of a page. */
export const filesOf = (html: string): string[] => [...html.matchAll(/ (?:data-src|data-cml|src)="((?:generated|external|figures)\/[\w./-]+)"/g)].map((m) => inside(m[1] ?? ''));

/** Saves the pages, images and XML of a book that are not saved yet, one at a time. To start again, delete the folder. */
export async function fetchBook(config: Config, cache: string): Promise<void> {
  const get = async (url: string, path: string): Promise<string> => {
    const file = join(cache, path);
    if (!existsSync(file)) {
      await pause(500);
      const response = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; textbook-fetch)' }, signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    }
    return readFileSync(file, 'utf8');
  };
  const page = (id: string) => get(`${config.source.url}${id}.html`, `pages/${id}.html`);
  const dated = join(cache, 'fetched.json');
  mkdirSync(cache, { recursive: true });
  if (!existsSync(dated)) writeFileSync(dated, JSON.stringify({ fetchedAt: new Date().toISOString().slice(0, 10) }));

  await page(config.index);
  for (const { id: chapter, sections } of readContents(await page(config.contents), config.trial?.chapters)) {
    await page(chapter);
    for (const { id } of sections) for (const path of new Set(filesOf(await page(id)))) await get(`${config.source.url}${path}`, `files/${path}`);
  }
  const raw = `${config.source.repository.replace('github.com', 'raw.githubusercontent.com')}/${config.source.commit}`;
  const xml = async (path: string): Promise<void> => {
    const text = await get(`${raw}/${inside(path)}`, `source/${path}`);
    for (const [, href = ''] of text.replaceAll(/<!--[^]*?-->/g, '').matchAll(/<xi:include\s[^>]*?href="([^"]+)"/g)) await xml(join(dirname(path), href));
  };
  if (!config.xml.made) await xml(config.xml.root);
}
