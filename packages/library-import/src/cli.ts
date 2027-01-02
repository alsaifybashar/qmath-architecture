import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { convertBook, withBook } from './book.js';
import { CONFIGS, keepsColours, type Config } from './config.js';
import { readContents } from './convert.js';
import { fetchBook, filesOf } from './fetch.js';
import { convertImage, type Image } from './image.js';
import { verifyBook, verifyImages } from './verify.js';

const root = join(import.meta.dirname, '..');
const published = join(root, '../../apps/web/public/content/books');
/** A trial is not shown to students, so it stays beside its pages. */
const booksOf = (config: Config, cache: string) => (config.trial ? join(cache, 'books') : published);
const say = (line: string) => process.stdout.write(`${line}\n`);

async function convert(config: Config, cache: string): Promise<void> {
  const page = (id: string) => readFileSync(join(cache, 'pages', `${id}.html`), 'utf8');
  const images = new Map<string, Image>();
  for (const { sections } of readContents(page(config.contents), config.trial?.chapters)) {
    for (const path of sections.flatMap(({ id }) => filesOf(page(id)))) {
      // What we leave out is not read: a photograph in a drawing would not pass.
      if (path.endsWith('.xml') || images.has(path) || config.pictures[path]?.removed) continue;
      const name = path.replace(/^.*\//, '').replace(/-diagcess\.svg$/, '.svg');
      images.set(path, await convertImage(name, readFileSync(join(cache, 'files', path)), keepsColours(config, name), config.rasterAbove));
    }
  }
  const describe = (path: string): string => {
    const xml = new DOMParser().parseFromString(readFileSync(join(cache, 'files', path), 'utf8'), 'text/xml');
    // The first annotation is about the whole drawing.
    return xml.getElementsByTagName('annotation')[0]?.getAttribute('speech2') ?? '';
  };
  const { fetchedAt } = JSON.parse(readFileSync(join(cache, 'fetched.json'), 'utf8')) as { fetchedAt: string };
  const { files, report } = convertBook({ config, fetchedAt, page, images, describe });

  const books = booksOf(config, cache);
  const folder = join(books, config.id, config.edition);
  // `interactive.json` is written by hand.
  for (const old of ['book.json', 'search.json', 'sections', 'images']) rmSync(join(folder, old), { recursive: true, force: true });
  let size = 0;
  for (const [path, content] of files) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
    size += Buffer.byteLength(content);
  }
  const index = join(books, 'index.json');
  writeFileSync(index, withBook(existsSync(index) ? JSON.parse(readFileSync(index, 'utf8')) : { books: [] }, config));
  say(`${report.sections} sections, ${report.formulas} formulas, ${report.images} images, ${(size / 1e6).toFixed(1)} MB`);
  say(`${report.emptyCells.length} empty Sage cells, each a link to the author's page`);
  for (const { section, id, page: url, title } of report.interactive) say(`Interactive figure: ${section} ${id} ${url} ${title}`);
}

const [command = '', bookId = ''] = process.argv.slice(2);
const config = CONFIGS[bookId];
const cache = join(root, '.cache', bookId);
if (!config || !['fetch', 'convert', 'verify'].includes(command)) {
  say(`Use: library fetch|convert|verify ${Object.keys(CONFIGS).join('|')}`);
  process.exitCode = 1;
} else if (command === 'fetch') await fetchBook(config, cache);
else if (command === 'convert') await convert(config, cache);
else {
  const folder = join(booksOf(config, cache), config.id, config.edition);
  const same = [verifyBook(config, folder, join(cache, 'source'), say), await verifyImages(config, folder, join(cache, 'files'), say)];
  if (same.includes(false)) process.exitCode = 1;
}
