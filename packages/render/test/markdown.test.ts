import { describe, expect, it } from 'vitest';
import { formulasOf, renderInline, renderMarkdown } from '../src/markdown.js';

describe('renderMarkdown', () => {
  it('renders Markdown with inline and display KaTeX', () => {
    const html = renderMarkdown('# Limits\n\nLet $x^2$ grow.\n\n$$\\int_0^1 x\\,dx$$');
    expect(html).toContain('<h1>Limits</h1>');
    expect(html).toContain('class="katex"');
    expect(html).toContain('katex-display');
  });

  it('leaves math inside code spans and escaped dollars alone', () => {
    expect(renderMarkdown('`$x$`')).toContain('<code>$x$</code>');
    expect(renderMarkdown('costs \\$5 and \\$6')).not.toContain('katex');
    expect(renderMarkdown('a lone $ sign')).not.toContain('katex');
    expect(renderMarkdown('costs $5, or $10 with tax')).not.toContain('katex');
    expect(renderMarkdown('from $ 5 to $x$')).toMatch(/from \$ 5 to <span class="katex">/);
  });

  it('escapes raw HTML instead of passing it through', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\nhi <img src=x onerror=alert(1)>');
    expect(html).not.toMatch(/<script|<img/);
    expect(html).toContain('&lt;script&gt;');
  });

  it.each(['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'vbscript:x', 'data:text/html,<b>x</b>'])('does not link %s', (url) => {
    expect(renderMarkdown(`[click](${url})`)).not.toContain('<a');
  });

  it('keeps ordinary links', () => {
    expect(renderMarkdown('[docs](https://example.org/a) [rel](/en/courses)')).toMatch(/href="https:\/\/example.org\/a".*href="\/en\/courses"/);
  });

  it.each(['\\href{javascript:alert(1)}{x}', '\\url{https://evil.example}', '\\htmlClass{x}{y}', '\\includegraphics{a.png}'])('refuses KaTeX %s', (cmd) => {
    const html = renderMarkdown(`$${cmd}$`);
    expect(html).not.toContain('<a');
    expect(html).not.toContain('katex-html');
    expect(html).toContain('qm-math-error');
  });

  it('shows broken LaTeX as an error instead of throwing', () => {
    expect(() => renderMarkdown('$\\frac{1}{$')).not.toThrow();
  });

  it('renders inline Markdown without a paragraph', () => {
    expect(renderInline('a *b* $c$')).toMatch(/^a <em>b<\/em> <span class="katex">/);
  });
});

describe('formula blocks', () => {
  const block = ':::formula The *chain* rule for $x$\n\nIf $f$ is smooth:\n$$f(g(x))$$\n\n- a\n- b\n:::';

  it('renders a titled figure, and the text around it as usual', () => {
    const html = renderMarkdown(`Before\n${block}\nAfter`);
    expect(html).toMatch(/^<p>Before<\/p>\n<figure class="qm-formula">\s*<figcaption>The <em>chain<\/em> rule for <span class="katex">/);
    expect(html).toMatch(/katex-display.*<li>b<\/li>\s*<\/ul>\s*<\/figure>\s*<p>After<\/p>\n$/s);
  });

  it('collects only the blocks, in order, and they render the same again', () => {
    const second = ':::formula Second\ntext\n:::';
    const collected = formulasOf(`# Secret\n\n${block}\n\nsecret text\n\n- item\n\n  :::formula Second\n  text\n  :::\n\nsecret end`);
    expect(collected).toBe(`${block}\n\n${second}`);
    expect(renderMarkdown(collected)).toBe(renderMarkdown(block) + renderMarkdown(second));
    expect(formulasOf('no formula')).toBe('');
  });

  it.each([
    ['no title', ':::formula\ntext\n:::'],
    ['no end', ':::formula Title\ntext'],
    ['its end outside the list item', '- :::formula Title\n  text\n\nsecret\n\n:::'],
    ['another name', ':::formulas Title\ntext\n:::'],
    ['a code fence around it', '```\n:::formula Title\ntext\n:::\n```'],
    ['code indentation', '    :::formula Title\n    text\n    :::'],
  ])('is no formula with %s, and stays visible as text', (_name, markdown) => {
    expect(formulasOf(markdown)).toBe('');
    expect(renderMarkdown(markdown)).toContain(':::formula');
  });

  it('escapes HTML in the title and the text', () => {
    expect(renderMarkdown(':::formula <b>x</b>\n<img src=x>\n:::')).not.toMatch(/<b>|<img/);
  });
});
