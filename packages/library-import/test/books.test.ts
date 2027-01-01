import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { checkHtml } from '../src/check.js';
import { cleanSvg } from '../src/image.js';
import { bookSchema, indexSchema, searchSchema, sectionSchema } from '../src/schema.js';
import { checkTex } from '../src/tex.js';

const root = join(import.meta.dirname, '../../../apps/web/public/content/books');
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), 'utf8'));
const { books } = indexSchema.parse(read('index.json'));

it('holds the index and one edition of each book in it, and nothing else', () => {
  expect(readdirSync(root).sort()).toEqual(['index.json', ...books.map((b) => b.id)].sort());
  for (const b of books) expect(readdirSync(join(root, b.id))).toEqual([b.edition]);
});

describe.each(books)('$id', (entry) => {
  const folder = join(entry.id, entry.edition);
  const files = readdirSync(join(root, folder), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
  const book = bookSchema.parse(read(join(folder, 'book.json')));
  const list = book.chapters.flatMap((c) => c.sections);
  const sections = list.map((s) => ({ ...s, ...sectionSchema.parse(read(join(folder, 'sections', `${s.id}.json`))) }));
  const checked = new Map(sections.map((s) => [s.id, checkHtml(s.html)]));
  const images = new Set([...checked.values()].flatMap((c) => c.images.map((i) => i.src)));

  it('says the same in the index and in the book, with a licence and a source', () => {
    expect(book).toMatchObject(entry);
    expect(sections.map(({ id, number, title }) => ({ id, number, title }))).toEqual(list);
    expect(new Set(list.map((s) => s.id)).size).toBe(list.length);
  });

  it('is below 15 MB and has no other files', () => {
    const allowed = new Set(['book.json', 'search.json', ...list.map((s) => `sections/${s.id}.json`), ...images]);
    expect(files.map((f) => relative(join(root, folder), f)).filter((f) => !allowed.has(f))).toEqual([]);
    expect(files.reduce((sum, f) => sum + statSync(f).size, 0)).toBeLessThan(15_000_000);
  });

  it('lists the blocks and figures of each section', () => {
    for (const s of sections) {
      expect(s.blocks).toEqual(checked.get(s.id)?.blocks);
      expect(s.figures.map((f) => f.id)).toEqual([...s.html.matchAll(/<figure class="bk-figure" id="([^"]+)"/g)].map((m) => m[1]));
      // Plain text: no element, no TeX.
      expect(s.figures.filter((f) => /<\/?[a-z]|[\\⟦]|^$/.test(f.caption))).toEqual([]);
    }
  });

  it('has a target for each link and each search entry', () => {
    const there = (sectionId: string, anchor?: string) => anchor === undefined ? checked.has(sectionId) : (checked.get(sectionId)?.ids.includes(anchor) ?? false);
    const links = [...checked.values()].flatMap((c) => c.links);
    expect(links.filter((href) => {
      const [, bookId, sectionId = '', anchor] = /^\/library\/([^/#]+)\/([^/#]+)(?:#([^#]+))?$/.exec(href) ?? [];
      return bookId !== book.id || !there(sectionId, anchor);
    })).toEqual([]);
    const { entries } = searchSchema.parse(read(join(folder, 'search.json')));
    expect(entries.filter((e) => e.kind === 'heading' && !e.anchor).map(({ sectionId, text }) => ({ sectionId, text }))).toEqual(list.map((s) => ({ sectionId: s.id, text: s.title })));
    expect(entries.filter((e) => !there(e.sectionId, e.anchor))).toEqual([]);
  });

  it('has each image, and each drawing holds nothing but a drawing', () => {
    expect([...images].filter((src) => !existsSync(join(root, folder, src)))).toEqual([]);
    for (const src of images) {
      if (!src.endsWith('.svg')) continue;
      const svg = readFileSync(join(root, folder, src), 'utf8');
      expect(cleanSvg(svg).svg).toBe(svg);
    }
  }, 60_000);

  it('has pictures of the type that their names say', async () => {
    const types: Record<string, string> = { '.jpg': 'jpeg', '.webp': 'webp' };
    for (const src of images) if (!src.endsWith('.svg')) expect((await sharp(join(root, folder, src)).metadata()).format, src).toBe(types[extname(src)]);
  });

  it('has formulas that the installed KaTeX renders', () => {
    const formulas = new Map([...checked.values()].flatMap((c) => c.formulas).map((f) => [`${f.display}${f.tex}`, f]));
    for (const { tex, display } of formulas.values()) expect(() => checkTex(tex, display, book.macros)).not.toThrow();
  }, 120_000);
});
