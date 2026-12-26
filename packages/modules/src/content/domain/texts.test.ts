import { renderMarkdown } from '@qmath/render';
import { describe, expect, it } from 'vitest';
import { textProblems } from './texts.js';

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&amp;': '&' };
/** What a text without maths shows, with white space as one space. */
const visible = (markdown: string) =>
  renderMarkdown(markdown)
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:lt|gt|quot|amp);/g, (entity) => ENTITIES[entity] as string)
    .replace(/\s+/g, ' ')
    .trim();

describe('textProblems (LRN-04a)', () => {
  it('accepts only text of which the renderer shows every character', () => {
    // mulberry32 of prng.ts, which belongs to exams.
    let state = 20270103;
    const random = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const parts = [
      '1', '23', 'a', 'kr', ' ', ' ', '\n', '\n\n', '+', '-', '−', '=', '.', ',', ':', ')', '(', '/', '|', '#', '>', '<', '!', '^', '~', '&', ';', '    ', '\t', '%', '"', '@',
      '*', '_', '`', '\\', '[', ']', '~~', '&#42;', '&ast', '---', '===', '1. ', '- ', ':::', 'http://a.b', '\\$', '\r',
    ];
    let accepted = 0;
    for (let n = 0; n < 60_000; n++) {
      const text = Array.from({ length: 2 + Math.floor(random() * 7) }, () => parts[Math.floor(random() * (random() < 0.7 ? 32 : parts.length))]).join('');
      if (textProblems(text).length > 0) continue;
      accepted += 1;
      expect(visible(text), JSON.stringify(text)).toBe(text.replaceAll('\\$', '$').replace(/\s+/g, ' ').trim());
    }
    expect(accepted).toBeGreaterThan(10_000);
  }, 60_000);

  it('knows as maths only what the renderer draws as maths', () => {
    const parts = ['$', '$', '$$', 'x', '5', ' ', '\n', '+', '{2}', '=', '\n\n', '^2', '\\,', ' kr ', 'a|b'];
    let state = 7;
    const next = (n: number) => (state = (state * 48271) % 2147483647) % n;
    let accepted = 0;
    for (let n = 0; n < 60_000; n++) {
      const text = Array.from({ length: 3 + next(7) }, () => parts[next(parts.length)]).join('');
      if (!text.includes('$') || textProblems(text).length > 0) continue;
      accepted += 1;
      // A dollar sign that the renderer does not read as maths stays in view.
      expect(visible(text), JSON.stringify(text)).not.toContain('$');
    }
    expect(accepted).toBeGreaterThan(1_000);
  }, 60_000);
});
