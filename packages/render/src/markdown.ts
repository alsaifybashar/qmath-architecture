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

/** Lesson Markdown with LaTeX to HTML that is safe to insert: no author markup, script or links outside http(s), mailto and relative paths. */
export function renderMarkdown(markdown: string): string {
  return md.render(markdown);
}

/** One paragraph's worth of Markdown, without the wrapping `<p>`: step texts and captions. */
export function renderInline(markdown: string): string {
  return md.renderInline(markdown);
}
