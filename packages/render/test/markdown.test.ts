import { describe, expect, it } from 'vitest';
import { formulaBlocks, formulasOf, headingId, renderHeading, renderInline, renderLesson, renderMarkdown } from '../src/markdown.js';
import { splitBody } from '../src/split-body.js';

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

describe('lesson headings', () => {
  const ids = (markdown: string) => renderLesson(markdown).headings.map((h) => h.id);

  it.each([
    ['Kedjeregeln', 'h-Kedjeregeln'],
    ['Gränsvärden på  ön', 'h-Gränsvärden-på-ön'],
    ['Gra\u0308nsva\u0308rden', 'h-Gränsvärden'],
    ['The rule for $x_1$', 'h-The-rule-for-_24_x_5f_1_24_'],
    ['$\\int$', 'h-_24__5c_int_24_'],
    ['+', 'h-_2b_'],
    ['😀', 'h-_1f600_'],
  ])('gives %j the ID %s, in the lesson and on its own', (text, id) => {
    expect(headingId(text)).toBe(id);
    expect(ids(`## ${text}`)).toEqual([id]);
  });

  it('keeps headings apart that differ only in symbols or case, so a search hit opens the right one', () => {
    const texts = ['$x+y$', '$x-y$', '$x$', '$X$', 'C', 'C++', 'a-b', 'a b', 'a_b', '∫', '∑'];
    expect(new Set(texts.map(headingId)).size).toBe(texts.length);
  });

  it('numbers a repeated heading, the first without a number, and never like another heading', () => {
    expect(ids('# A\n\n# A 2\n\n## A\n\n# A~2\n\n> # A')).toEqual(['h-A', 'h-A-2', 'h-A~2', 'h-A_7e_2', 'h-A~3']);
  });

  it('leaves the plain ID to the `#` heading that search lists, below an underlined one with the same text', () => {
    expect(ids('Hej\n===\n\n## Hej\n\nHej\n---\n\n## Hej')).toEqual(['h-Hej~u', 'h-Hej', 'h-Hej~u~2', 'h-Hej~2']);
  });

  it('never lets HTML or a space into an ID', () => {
    const texts = ['"><script>alert(1)</script>', "' onclick='x", '<img src=x onerror=alert(1)>', '&quot; &#34;', '\u202e\u200b\ud800'];
    for (const text of texts) expect(headingId(text)).toMatch(/^h-[\p{L}\p{N}_-]+$/u);
    expect(renderLesson(texts.map((t) => `# ${t}`).join('\n')).html).not.toMatch(/<script|<img|<h1[^>]* on/);
  });

  it('changes nothing in the HTML but the IDs, and finds headings where the page has them', () => {
    const markdown = ['# One $x$', 'text', '- ## In a list', '', 'Under', '===', '', '#', '', ':::formula Title', '### In a formula', ':::', '', '```', '# code', '```', '', '[one][1] {{widget:0}}', '', '[1]: /en/courses'].join('\n');
    const { html, headings } = renderLesson(markdown);
    expect(headings.map((h) => h.id)).toEqual(['h-One-_24_x_24_', 'h-In-a-list', 'h-Under~u', 'h-In-a-formula']);
    expect(html.replace(/(<h\d) id="[^"]+"/g, '$1')).toBe(renderMarkdown(markdown));
    expect(renderMarkdown(markdown)).not.toContain(' id=');
  });

  it('draws a heading for a link: with its maths, without its own links', () => {
    const html = 'See <em>this</em> on <span class="katex">';
    for (const drawn of [renderHeading('See [*this*](/x) on $x$'), renderLesson('# See [*this*][1] on $x$\n\n[1]: /x').headings[0]?.html]) {
      expect(drawn?.startsWith(html)).toBe(true);
      expect(drawn).not.toContain('<a ');
    }
    expect(renderHeading('')).toBe('');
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

  it('lists the title and the text of each block, equal titles too', () => {
    const code = ':::formula The *chain* rule\n```\n:::\n:::formula x\n```\nend\n:::';
    const blocks = formulaBlocks(`# Secret\n\n${block}\nsecret\n\n- item\n\n  :::formula   The *chain* rule  \n  text\n  :::\n\n${code}`);
    expect(blocks).toEqual([
      { title: 'The *chain* rule for $x$', markdown: block, hasBody: true },
      { title: 'The *chain* rule', markdown: ':::formula   The *chain* rule  \ntext\n:::', hasBody: true },
      { title: 'The *chain* rule', markdown: code, hasBody: true },
    ]);
    // The web app reads the blocks from the text that the publisher wrote.
    expect(formulaBlocks(blocks.map((b) => b.markdown).join('\n\n'))).toEqual(blocks);
    expect(formulaBlocks('no formula')).toEqual([]);
  });

  it.each(['', '\n', '\n[1]: https://example.org'])('knows a block with only a title, and still collects it', (body) => {
    const markdown = `:::formula Title${body}\n:::`;
    expect(formulaBlocks(markdown)).toEqual([{ title: 'Title', markdown, hasBody: false }]);
    expect(formulasOf(markdown)).toBe(markdown);
  });

  it.each([
    ['no title', ':::formula\ntext\n:::'],
    ['no end', ':::formula Title\ntext'],
    ['its end outside the list item', '- :::formula Title\n  text\n\nsecret\n\n:::'],
    ['no end before the next formula', ':::formula Title\ntext\n\nsecret\n\n:::formulas\n- :::formula'],
    ['its end only in a code fence', ':::formula Title\ntext\n\n```\n:::\n```'],
    ['a widget inside', ':::formula Title\ntext\n\n{{widget:0}}\n\n:::'],
    ['another name', ':::formulas Title\ntext\n:::'],
    ['a code fence around it', '```\n:::formula Title\ntext\n:::\n```'],
    ['code indentation', '    :::formula Title\n    text\n    :::'],
  ])('is no formula with %s, and stays visible as text', (_name, markdown) => {
    expect(formulasOf(markdown)).toBe('');
    expect(renderMarkdown(markdown)).toContain(':::formula');
  });

  it.each([
    ['a list', '- a\n- b\n'],
    ['a nested list', '- a\n  - b\n'],
    ['a numbered list', '1. a\n'],
    ['a quote', '> a\n'],
    ['text', 'a\n'],
  ])('starts right below %s without an empty line', (_name, before) => {
    expect(formulasOf(before + block)).toBe(block);
    expect(renderMarkdown(`${before}${block}`)).toBe(renderMarkdown(before) + renderMarkdown(block));
  });

  it.each([
    ['the next line', ''],
    ['a quote', '> '],
    ['a list', '- '],
  ])('does not hold another formula in %s: the outer one stays text and the inner one counts once', (_name, prefix) => {
    const markdown = [':::formula Outer', 'prose', '', `${prefix}:::formula Inner`, ...['text', ':::'].map((l) => prefix.replace('-', ' ') + l), '', ':::'].join('\n');
    expect(formulasOf(markdown)).toBe(':::formula Inner\ntext\n:::');
    expect(renderMarkdown(markdown)).toContain('<p>:::formula Outer\nprose</p>');
  });

  it.each(['```', '~~~~'])('goes on after a code fence %s that holds `:::` and a marker', (fence) => {
    const code = `:::formula Title\n${fence}text\n:::\n:::formula x\n{{widget:0}}\n${fence}\nend\n:::`;
    expect(formulasOf(`${code}\n\nafter`)).toBe(code);
  });

  it('keeps a widget and its text whole when the author puts it in a formula', () => {
    const parts = splitBody(renderMarkdown(':::formula Title\ntext\n\n{{widget:0}}\n\nmore\n:::'), 1);
    expect(parts).toEqual([{ html: '<p>:::formula Title\ntext</p>\n' }, { widget: 0 }, { html: '<p>more\n:::</p>\n' }]);
  });

  it('escapes HTML in the title and the text', () => {
    expect(renderMarkdown(':::formula <b>x</b>\n<img src=x>\n:::')).not.toMatch(/<b>|<img/);
  });
});
