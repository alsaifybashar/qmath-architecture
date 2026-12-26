import katex from 'katex';
import MarkdownIt, { type Token } from 'markdown-it';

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

// A definition or law on the course's formula sheet: `:::formula Title`, its Markdown, then `:::` on a line of its own. The
// title is required, and a block with no end, or with another formula or a widget inside, is no block: a mistake stays
// visible as text in the preview.
const NOT_IN_FORMULA = /:::[ \t]*formula\b|\{\{widget:\d+\}\}/;
md.block.ruler.before(
  'fence',
  'formula',
  (state, startLine, endLine, silent) => {
    // Right below a list the line is less indented than the list item, which it ends.
    const base = Math.min(state.blkIndent, state.sCount[startLine] ?? 0);
    const indent = (line: number) => (state.sCount[line] ?? 0) - base;
    const text = (line: number) => state.src.slice((state.bMarks[line] ?? 0) + (state.tShift[line] ?? 0), state.eMarks[line]).trim();
    const title = indent(startLine) < 4 ? /^:::[ \t]*formula[ \t]+(.+)$/.exec(text(startLine))?.[1] : undefined;
    if (title === undefined) return false;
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
      if (NOT_IN_FORMULA.test(line)) return false;
      fence = /^(?:`{3,}(?=[^`]*$)|~{3,})/.exec(line)?.[0] ?? '';
    }
    if (end >= endLine) return false;
    if (silent) return true;

    const open = state.push('formula_open', 'figure', 1);
    open.block = true;
    open.attrSet('class', 'qm-formula');
    open.content = state.getLines(startLine, end + 1, state.blkIndent, false).trim();
    state.push('formula_title_open', 'figcaption', 1);
    const caption = state.push('inline', '', 0);
    caption.content = title;
    caption.map = [startLine, startLine + 1];
    caption.children = [];
    state.push('formula_title_close', 'figcaption', -1);
    const { lineMax } = state;
    state.lineMax = end;
    state.md.block.tokenize(state, startLine + 1, end);
    state.lineMax = lineMax;
    state.push('formula_close', 'figure', -1).block = true;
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
    .parse(markdown, {})
    .flatMap((t, i, tokens) => (t.type === 'formula_open' ? [{ title: tokens[i + 2]?.content ?? '', markdown: t.content, hasBody: tokens[i + 4]?.type !== 'formula_close' }] : []));
}

/** Only the formula blocks of a lesson, in order, as Markdown that `renderMarkdown` shows the same way; '' without any. */
export function formulasOf(markdown: string): string {
  return formulaBlocks(markdown)
    .map((b) => b.markdown)
    .join('\n\n');
}

/** Lesson Markdown with LaTeX to HTML that is safe to insert: no author markup, script or links outside http(s), mailto and relative paths. */
export function renderMarkdown(markdown: string): string {
  return md.render(markdown);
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

/** `renderMarkdown` with an ID on each heading. Only for the one lesson body of a page: other texts share a page, so they get no IDs. */
export function renderLesson(markdown: string): { html: string; headings: LessonHeading[] } {
  const env = {};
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
