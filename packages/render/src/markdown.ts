import katex from 'katex';
import MarkdownIt, { type StateBlock, type Token } from 'markdown-it';
import type { RenderLocale } from './messages.js';

// KaTeX commands that link, load or inject markup. KaTeX's `trust: false` already refuses them; this makes it explicit.
const UNSAFE_TEX = /\\(?:href|url|includegraphics|htmlClass|htmlId|htmlStyle|htmlData)\b/;

function tex(source: string, displayMode: boolean): string {
  if (UNSAFE_TEX.test(source)) return `<code class="qm-math-error">${md.utils.escapeHtml(source)}</code>`;
  return katex.renderToString(source, { displayMode, throwOnError: false, trust: false, strict: 'ignore', maxExpand: 500, maxSize: 20 });
}

// Raw HTML is escaped, and markdown-it refuses javascript:, vbscript:, file: and non-image data: links (README §5.2).
const md = new MarkdownIt({ html: false, linkify: false, typographer: false });

// `$x$` inline and `$$x$$` display math, both inside one paragraph. Runs before backticks, but a `$` inside a code span
// is never reached because the code span starts first. `\$` is a literal dollar (markdown-it's escape rule runs first).
md.inline.ruler.after('escape', 'math', (state, silent) => {
  const { src, pos } = state;
  if (src.charCodeAt(pos) !== 0x24) return false;
  const delimiter = src.startsWith('$$', pos) ? '$$' : '$';
  const from = pos + delimiter.length;
  // Pandoc's rule for inline math, so prose prices such as "$5 or $10" stay text: no space after the opening `$`,
  // and a closing `$` has no space before it and no digit after it.
  const inline = delimiter === '$';
  if (inline && /\s/.test(src.charAt(from))) return false;
  let end = src.indexOf(delimiter, from);
  while (end !== -1 && (src.charCodeAt(end - 1) === 0x5c || (inline && (/\s/.test(src.charAt(end - 1)) || /\d/.test(src.charAt(end + 1)))))) {
    end = src.indexOf(delimiter, end + 1);
  }
  if (end === -1 || end === from) return false;
  if (!silent) {
    const token = state.push('math', 'math', 0);
    token.content = src.slice(from, end);
    token.markup = delimiter;
  }
  state.pos = end + delimiter.length;
  return true;
});
md.renderer.rules['math'] = (tokens, i) => {
  const token = tokens[i];
  return token ? tex(token.content, token.markup === '$$') : '';
};

const SHOW_ANSWER: Record<RenderLocale, string> = { en: 'Show the answer', sv: 'Visa svaret' };

/** The parser of the search file, which knows no blocks (`buildSearch` of the content module). */
const plain = new MarkdownIt();

/** The lines where the public search file finds a `#` heading. Right below a list it can read a line of code as one. */
function searchHeadings(markdown: string): number[] {
  return plain.parse(markdown, {}).flatMap((t) => (t.type === 'heading_open' && t.markup.startsWith('#') && t.map ? [t.map[0]] : []));
}

/**
 * The lines of a block as Markdown of their own. `getLines` leaves a tab where it stood behind a list or quote marker; at the
 * start of a line it has another width, and would turn the text into code or lose a level of a list.
 */
function linesOf(state: StateBlock, from: number, to: number, indent: number): string {
  return Array.from({ length: to - from }, (_, i) => {
    const line = state.getLines(from + i, from + i + 1, indent, false);
    const space = /^[ \t]*/.exec(line)?.[0] ?? '';
    const width = [...space].reduce((w, c) => (c === '\t' ? w + 4 - (w % 4) : w + 1), 0);
    const inPlace = Math.max((state.sCount[from + i] ?? 0) - indent, 0);
    return width !== inPlace ? ' '.repeat(inPlace) + line.slice(space.length) : line;
  }).join('\n');
}

// Two blocks with one rule: `:::formula Title`, a definition or law on the course's formula sheet, and `:::question Text`,
// whose answer the student opens. Below that line comes the Markdown, then `:::` on a line of its own. The title is required.
// A block with no end, or with another block or a widget inside, is no block: a mistake stays visible as text in the preview.
// The same goes for a question without an answer or with a heading, which would be in the search file, and for every question
// when the caller gives no language: exercises, exam questions, the tutor and widgets have none.
const BLOCK = /^:::[ \t]*(formula|question)[ \t]+(.+)$/;
const NOT_INSIDE = /:::[ \t]*(?:formula|question)\b|\{\{widget:\d+\}\}/;
md.block.ruler.before(
  'fence',
  'titled_block',
  (state, startLine, endLine, silent) => {
    // Right below a list the line is less indented than the list item, which it ends.
    const base = Math.min(state.blkIndent, state.sCount[startLine] ?? 0);
    const indent = (line: number) => (state.sCount[line] ?? 0) - base;
    const text = (line: number) => state.src.slice((state.bMarks[line] ?? 0) + (state.tShift[line] ?? 0), state.eMarks[line]).trim();
    const [, name, title] = (indent(startLine) < 4 && BLOCK.exec(text(startLine))) || [];
    if (name === undefined || title === undefined || (name === 'question' && !state.env.locale)) return false;
    let end = startLine + 1;
    // Inside a code fence, `:::` is code.
    let fence = '';
    for (; end < endLine; end += 1) {
      const line = text(end);
      // Less indented text ends the list item the block is in.
      if (indent(end) < 0 && line !== '') return false;
      if (fence !== '') {
        if (line.startsWith(fence) && line.replaceAll(fence.charAt(0), '') === '') fence = '';
        continue;
      }
      if (line === ':::') break;
      if (NOT_INSIDE.test(line)) return false;
      fence = /^(?:`{3,}(?=[^`]*$)|~{3,})/.exec(line)?.[0] ?? '';
    }
    if (end >= endLine) return false;

    // The loop above only guesses where a code fence is, so what is inside is read once more. There a block is just a mark:
    // blocks in blocks would double the work at each level.
    if (!state.env.marksOnly) {
      const inside = md.parse(linesOf(state, startLine + 1, end, base), { locale: 'en', marksOnly: true });
      const has = (type: string) => inside.some((t) => t.type === type);
      if (has('question_open')) return false;
      if (name === 'question') {
        const widget = [title, ...inside.filter((t) => t.type === 'inline').map((t) => t.content)].some((s) => NOT_INSIDE.test(md.utils.unescapeAll(s)));
        if (inside.length === 0 || widget || has('formula_open') || has('heading_open')) return false;
        state.env.searchHeadings ??= searchHeadings(state.src);
        if ((state.env.searchHeadings as number[]).some((line) => line > startLine && line < end)) return false;
      }
    }
    if (silent) return true;

    const open = state.push(`${name}_open`, name === 'formula' ? 'figure' : 'div', 1);
    open.block = true;
    open.attrSet('class', `qm-${name}`);
    open.content = linesOf(state, startLine, end + 1, state.blkIndent).trim();
    if (state.env.marksOnly) {
      state.push(`${name}_close`, open.tag, -1);
      state.line = end + 1;
      return true;
    }
    const titleOpen = state.push(`${name}_title_open`, name === 'formula' ? 'figcaption' : 'p', 1);
    if (name === 'question') titleOpen.attrSet('class', 'qm-question-text');
    const caption = state.push('inline', '', 0);
    caption.content = title;
    caption.map = [startLine, startLine + 1];
    caption.children = [];
    state.push(`${name}_title_close`, titleOpen.tag, -1);
    if (name === 'question') {
      state.push('answer_open', 'details', 1).block = true;
      state.push('summary_open', 'summary', 1);
      const label = state.push('inline', '', 0);
      label.content = SHOW_ANSWER[state.env.locale as RenderLocale];
      label.children = [];
      state.push('summary_close', 'summary', -1).block = true;
    }
    const { lineMax } = state;
    state.lineMax = end;
    state.md.block.tokenize(state, startLine + 1, end);
    state.lineMax = lineMax;
    if (name === 'question') state.push('answer_close', 'details', -1).block = true;
    state.push(`${name}_close`, open.tag, -1).block = true;
    state.line = end + 1;
    return true;
  },
  { alt: ['paragraph', 'reference', 'blockquote', 'list'] },
);

export interface FormulaBlock {
  /** Inline Markdown. */
  title: string;
  /** The whole block, with its title and markers. */
  markdown: string;
  /** False for a title with nothing below it. */
  hasBody: boolean;
}

/** The formula blocks of a lesson or a formula sheet, in order. */
export function formulaBlocks(markdown: string): FormulaBlock[] {
  // After `formula_open` come `formula_title_open`, the title as `inline`, `formula_title_close` and the body.
  return md
    .parse(markdown, { locale: 'en' })
    .flatMap((t, i, tokens) => (t.type === 'formula_open' ? [{ title: tokens[i + 2]?.content ?? '', markdown: t.content, hasBody: tokens[i + 4]?.type !== 'formula_close' }] : []));
}

/** Only the formula blocks of a lesson, in order, as Markdown that `renderMarkdown` shows the same way; '' without any. */
export function formulasOf(markdown: string): string {
  return formulaBlocks(markdown)
    .map((b) => b.markdown)
    .join('\n\n');
}

export interface QuestionBlock {
  /** Inline Markdown. */
  question: string;
  /** The whole block as its lesson shows it, safe to insert. */
  html: string;
}

/**
 * The questions with an answer to open of a lesson, in order. The HTML comes from the lesson as a whole: taken out of a list,
 * the Markdown of a block with tabs can mean something else.
 */
export function questionBlocks(markdown: string, locale: RenderLocale = 'en'): QuestionBlock[] {
  const env = { locale };
  const tokens = md.parse(markdown, env);
  let start = 0;
  return tokens.flatMap((t, i) => {
    if (t.type === 'question_open') start = i;
    if (t.type !== 'question_close') return [];
    return [{ question: tokens[start + 2]?.content ?? '', html: md.renderer.render(tokens.slice(start, i + 1), md.options, env) }];
  });
}

/**
 * Lesson Markdown with LaTeX to HTML that is safe to insert: no author markup, script or links outside http(s), mailto and
 * relative paths. Only a lesson passes its `locale`: without it, a question block stays visible as text.
 */
export function renderMarkdown(markdown: string, locale?: RenderLocale): string {
  return md.render(markdown, { locale });
}

/**
 * The ID of a lesson heading, from its Markdown. Only letters, digits, `-` and `_` come out: spaces become `-` and anything
 * else its code point, so different headings (`$x+y$` and `$x-y$`) never share an ID. No ID of the page starts with `h-`.
 */
export function headingId(heading: string): string {
  return `h-${heading.normalize().trim().replace(/\s+/g, ' ').replace(/[^\p{L}\p{N}]/gu, (c) => (c === ' ' ? '-' : `_${(c.codePointAt(0) ?? 0).toString(16)}_`))}`;
}

/** A heading can hold a link, and it is drawn inside one. */
const renderInLink = (tokens: Token[] | null | undefined) =>
  md.renderer.render((tokens ?? []).filter((t) => t.type !== 'link_open' && t.type !== 'link_close'), md.options, {});

/** A heading's Markdown to HTML that fits inside a link. */
export function renderHeading(heading: string): string {
  return renderInLink(md.parseInline(heading, {})[0]?.children);
}

export interface LessonHeading {
  id: string;
  /** Fits inside a link. */
  html: string;
}

/** `renderMarkdown` with an ID on each heading. Only for the one lesson body of a page: other texts share a page, so they get no IDs. `locale` as there. */
export function renderLesson(markdown: string, locale?: RenderLocale): { html: string; headings: LessonHeading[] } {
  const env = { locale };
  const tokens = md.parse(markdown, env);
  const seen = new Map<string, number>();
  const headings: LessonHeading[] = [];
  tokens.forEach((token, i) => {
    const text = tokens[i + 1];
    if (token.type !== 'heading_open' || !text?.content) return;
    // The search lists only `#` headings, so an underlined one never takes the ID that a search hit opens.
    const first = headingId(text.content) + (token.markup.startsWith('#') ? '' : '~u');
    const count = (seen.get(first) ?? 0) + 1;
    seen.set(first, count);
    // `headingId` never writes `~`, so a numbered ID cannot be another heading's.
    const id = count === 1 ? first : `${first}~${count}`;
    token.attrSet('id', id);
    headings.push({ id, html: renderInLink(text.children) });
  });
  return { html: md.renderer.render(tokens, md.options, env), headings };
}

/** One paragraph's worth of Markdown, without the wrapping `<p>`: step texts and captions. */
export function renderInline(markdown: string): string {
  return md.renderInline(markdown);
}
