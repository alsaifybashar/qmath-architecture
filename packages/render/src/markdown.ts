import katex from 'katex';
import MarkdownIt from 'markdown-it';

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

/** Only the formula blocks of a lesson, in order, as Markdown that `renderMarkdown` shows the same way; '' without any. */
export function formulasOf(markdown: string): string {
  return md
    .parse(markdown, {})
    .flatMap((t) => (t.type === 'formula_open' ? [t.content] : []))
    .join('\n\n');
}

/** Lesson Markdown with LaTeX to HTML that is safe to insert: no author markup, script or links outside http(s), mailto and relative paths. */
export function renderMarkdown(markdown: string): string {
  return md.render(markdown);
}

/** One paragraph's worth of Markdown, without the wrapping `<p>`: step texts and captions. */
export function renderInline(markdown: string): string {
  return md.renderInline(markdown);
}
