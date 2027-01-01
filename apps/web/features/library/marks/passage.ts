import type { Mark } from './api';

/** A passage of a section: from a character of one block to the one before `endOffset` of the same or a later block. */
export interface Passage {
  startBlock: string;
  startOffset: number;
  endBlock: string;
  endOffset: number;
}

/** One character as the contract counts them (api.md §4.2): a Unicode code point of the text, or a whole formula. */
type Unit = { char: string } & ({ node: Text; at: number } | { formula: Element });
type Separator = { char: string; node?: undefined; formula?: undefined };

export const FORMULA = '\uFFFC';
export const MAX_QUOTE = 500;
/** A quote with fewer letters stands in too many places to trust the nearest one. */
const CLEAR_LETTERS = 16;
const WORD = /[\p{L}\p{N}\p{M}’'‑-]/u;
const LETTER = /[\p{L}\p{N}]/gu;

export const blocksOf = (text: ParentNode): Element[] => [...text.querySelectorAll('[data-block]')];

/** The characters of one block. The button that marks the block is ours, not the book's. */
export function unitsOf(block: Element): Unit[] {
  if (block.matches('.bk-fx')) return [{ char: FORMULA, formula: block }];
  const units: Unit[] = [];
  const walk = (parent: Element) => {
    for (const child of parent.childNodes) {
      if (child.nodeType === 3) {
        let at = 0;
        for (const char of (child as Text).data) {
          units.push({ char, node: child as Text, at });
          at += char.length;
        }
      } else if (child.nodeType === 1 && !(child as Element).matches('.qm-block-button')) {
        if ((child as Element).matches('.bk-fx')) units.push({ char: FORMULA, formula: child as Element });
        else walk(child as Element);
      }
    }
  };
  walk(block);
  return units;
}

const isIn = (range: Range, unit: Unit) =>
  'formula' in unit ? range.intersectsNode(unit.formula) : range.comparePoint(unit.node, unit.at) === 0 && range.comparePoint(unit.node, unit.at + unit.char.length) === 0;

/** What the student selected, grown to whole words and whole formulas. Undefined when none of it is text of a block. */
export function passageOf(text: HTMLElement, range: Range): Passage | undefined {
  // "Select all" holds the text too, but means the page.
  if (!text.contains(range.startContainer) && !text.contains(range.endContainer)) return undefined;
  const counts = (unit: Unit) => unit.char.trim() !== '' && isIn(range, unit);
  const blocks = blocksOf(text).filter((b) => range.intersectsNode(b));
  for (const first of blocks) {
    const units = unitsOf(first);
    let from = units.findIndex(counts);
    if (from < 0) continue;
    for (const last of blocks.toReversed()) {
      const ends = last === first ? units : unitsOf(last);
      let to = ends.findLastIndex(counts);
      if (to < 0) continue;
      const word = (unit: Unit | undefined) => unit !== undefined && WORD.test(unit.char);
      while (word(units[from]) && word(units[from - 1])) from--;
      while (word(ends[to]) && word(ends[to + 1])) to++;
      return { startBlock: first.id, startOffset: from, endBlock: last.id, endOffset: to + 1 };
    }
  }
  return undefined;
}

export function rangeOf(text: ParentNode, p: Passage): Range | undefined {
  const blocks = blocksOf(text);
  const unit = (id: string, at: number) => {
    const block = blocks.find((b) => b.id === id);
    return block && unitsOf(block)[at];
  };
  const first = unit(p.startBlock, p.startOffset);
  const last = unit(p.endBlock, p.endOffset - 1);
  if (!first || !last) return undefined;
  const range = document.createRange();
  if ('formula' in first) range.setStartBefore(first.formula);
  else range.setStart(first.node, first.at);
  if ('formula' in last) range.setEndAfter(last.formula);
  else range.setEnd(last.node, last.at + last.char.length);
  // An end before the start has moved the start.
  return range.collapsed ? undefined : range;
}

/** The characters of a passage, with a line break between two blocks. */
function contentOf(text: ParentNode, p: Passage): (Unit | Separator)[] {
  const blocks = blocksOf(text);
  const from = blocks.findIndex((b) => b.id === p.startBlock);
  const to = blocks.findIndex((b) => b.id === p.endBlock);
  if (from < 0) return [];
  return blocks.slice(from, to + 1).flatMap((block, i) => {
    const units = unitsOf(block).slice(i === 0 ? p.startOffset : 0, from + i === to ? p.endOffset : undefined);
    return i === 0 ? units : [{ char: '\n' }, ...units];
  });
}

/** The text the server keeps with the mark. */
export const quoteOf = (text: ParentNode, p: Passage) =>
  contentOf(text, p)
    .slice(0, MAX_QUOTE)
    .map((u) => u.char)
    .join('');

/** The same with its formulas as elements, for a list. */
export function quoteNodes(text: ParentNode, p: Passage): (string | Element)[] {
  const parts: (string | Element)[] = [];
  for (const unit of contentOf(text, p).slice(0, MAX_QUOTE)) {
    const last = parts.length - 1;
    if ('formula' in unit && unit.formula) parts.push(unit.formula);
    else if (typeof parts[last] === 'string') parts[last] += unit.char;
    else parts.push(unit.char);
  }
  return parts;
}

interface Index {
  ids: string[];
  /** Every character of the section, and for each position in it the block and the offset there. */
  all: string;
  at: Map<number, { block: number; offset: number }>;
  lengths: number[];
}
const indexes = new WeakMap<ParentNode, Index>();

function indexOf(text: ParentNode): Index {
  let index = indexes.get(text);
  if (!index) {
    const blocks = blocksOf(text);
    index = { ids: blocks.map((b) => b.id), all: '', at: new Map(), lengths: [] };
    for (const [block, el] of blocks.entries()) {
      const units = unitsOf(el);
      for (const [offset, { char }] of units.entries()) {
        index.at.set(index.all.length, { block, offset });
        index.all += char;
      }
      index.lengths.push(units.length);
      index.all += '\n';
    }
    indexes.set(text, index);
  }
  return index;
}

/**
 * Where a mark stands in `text`, which is the edition `edition` of its section. In another edition only the quote counts: most IDs of blocks are
 * positions, so a new paragraph gives the next ones another text. Undefined when the quote is gone, or stands in several places equally near.
 */
export function locate(text: ParentNode, mark: Pick<Mark, 'edition' | 'quote'> & { [K in keyof Passage]: Passage[K] | null }, edition: string): Passage | undefined {
  const { startBlock, startOffset, endBlock, endOffset, quote } = mark;
  if (startBlock === null || startOffset === null || endBlock === null || endOffset === null || quote === null) return undefined;
  const old: Passage = { startBlock, startOffset, endBlock, endOffset };
  const here = rangeOf(text, old) && old;
  if (mark.edition === edition) return here;
  const letters = quote.match(LETTER)?.length ?? 0;
  // Formulas alone say nothing: the quote does not hold their text.
  if (letters === 0) return undefined;
  if (here && quoteOf(text, here) === quote) return here;

  const { all, at, ids, lengths } = indexOf(text);
  const chars = [...quote];
  const cuts = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && WORD.test(a) && WORD.test(b);
  const before = ids.indexOf(startBlock);
  const found: { block: number; offset: number; end: number; far: number }[] = [];
  for (let i = all.indexOf(quote); i >= 0; i = all.indexOf(quote, i + 1)) {
    const start = at.get(i);
    const end = i + quote.length;
    if (start && !cuts(all[i - 1], chars[0]) && (chars.length === MAX_QUOTE || !cuts(chars.at(-1), all[end]))) found.push({ ...start, end, far: Math.abs(start.block - before) });
  }
  if (found.length > 1 && (before < 0 || letters < CLEAR_LETTERS)) return undefined;
  const [best, next] = found.sort((a, b) => a.far - b.far);
  if (!best || best.far === next?.far) return undefined;
  const from = { startBlock: ids[best.block] ?? '', startOffset: best.offset };
  if (chars.length === MAX_QUOTE) {
    // The quote is only the beginning. The length is known when the mark ends in the block where it begins, else its last block has to be there still.
    if (startBlock === endBlock) return { ...from, endBlock: from.startBlock, endOffset: Math.min(best.offset + endOffset - startOffset, lengths[best.block] ?? 0) };
    const whole = { ...from, endBlock, endOffset };
    if (rangeOf(text, whole) && quoteOf(text, whole) === quote) return whole;
  }
  let last = best.end - 1;
  while (last > 0 && !at.has(last)) last--;
  const end = at.get(last);
  return end && { ...from, endBlock: ids[end.block] ?? '', endOffset: end.offset + 1 };
}
