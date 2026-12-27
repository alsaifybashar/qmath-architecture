import { describe, expect, it } from 'vitest';
import { formulaBlocks, formulasOf, headingId, questionBlocks, renderHeading, renderInline, renderLesson, renderMarkdown } from '../src/markdown.js';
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

describe('question blocks', () => {
  const shown = (markdown: string) => renderMarkdown(markdown, 'en');
  const block = ':::question What is $|x|$ at *zero*?\nIt is $0$:\n\n- a\n- b\n\n```\n:::\n# code {{widget:0}}\n```\n:::';

  it('shows the question, and the answer closed below it', () => {
    const html = shown(`Before\n${block}\nAfter`);
    expect(html).toMatch(/^<p>Before<\/p>\n<div class="qm-question">\s*<p class="qm-question-text">What is <span class="katex">.*<\/span> at <em>zero<\/em>\?<\/p>\s*<details>\s*<summary>Show the answer<\/summary>\s*<p>It is /s);
    expect(html).toMatch(/<li>b<\/li>\s*<\/ul>\s*<pre><code>:::\n# code \{\{widget:0\}\}\n<\/code><\/pre>\s*<\/details>\s*<\/div>\s*<p>After<\/p>\n$/);
    expect(splitBody(html, 1)).toEqual([{ html }, { widget: 0 }]);
  });

  it('says it in the language of the lesson', () => {
    expect(renderMarkdown(block, 'sv')).toBe(shown(block).replace('Show the answer', 'Visa svaret'));
    expect(renderLesson(block, 'sv')).toEqual({ html: renderMarkdown(block, 'sv'), headings: [] });
    expect(renderLesson(block, 'en').html).toBe(renderMarkdown(block, 'en'));
  });

  it('lists the question and the HTML of the whole block, in order and in the language of the lesson', () => {
    const blocks = questionBlocks(`# Secret\n\n${block}\nsecret\n\n- item\n\n  :::question   Second?  \n  text\n  :::\n\n${block}`);
    expect(blocks).toEqual([
      { question: 'What is $|x|$ at *zero*?', html: shown(block) },
      { question: 'Second?', html: shown(':::question Second?\ntext\n:::') },
      { question: 'What is $|x|$ at *zero*?', html: shown(block) },
    ]);
    expect(questionBlocks(block, 'sv')[0]?.html).toBe(renderMarkdown(block, 'sv'));
    expect(questionBlocks('no question')).toEqual([]);
  });

  it.each([
    ['no question', ':::question\ntext\n:::'],
    ['no answer', ':::question Why?\n:::'],
    ['an empty answer', ':::question Why?\n\n[1]: https://example.org\n\n:::'],
    ['no end', ':::question Why?\ntext'],
    ['its end outside the list item', '- :::question Why?\n  text\n\nsecret\n\n:::'],
    ['its end only in a code fence', ':::question Why?\ntext\n\n```\n:::\n```'],
    ['a heading', ':::question Why?\ntext\n\n## Heading\n:::'],
    ['an underlined heading', ':::question Why?\ntext\n---\n:::'],
    ['a heading in a list', ':::question Why?\n- # Heading\n:::'],
    ['a heading in a quote', ':::question Why?\n> # Heading\n:::'],
    ['a heading after a code fence that a list holds', ':::question Why?\n- ```\n  x\n  ```\n\n# Heading\n\n```\nx\n:::'],
    ['a widget', ':::question Why?\ntext\n\n{{widget:0}}\n\n:::'],
    ['a widget written with an escape', ':::question Why?\n\\{{widget:0}}\n:::'],
    ['a widget written with an entity', ':::question Why?\n&#123;{widget:0}}\n:::'],
    ['a widget as the question', ':::question {{widget:0}}\ntext\n:::'],
    ['a formula', ':::question Why?\ntext\n\n:::formula Title\ntext\n:::\n\n:::'],
    ['another name', ':::questions Why?\ntext\n:::'],
    ['a code fence around it', '```\n:::question Why?\ntext\n:::\n```'],
    ['code indentation', '    :::question Why?\n    text\n    :::'],
  ])('is no question with %s, and stays visible as text', (_name, markdown) => {
    expect(questionBlocks(markdown)).toEqual([]);
    expect(shown(markdown)).toContain(':::question');
    expect(shown(markdown)).not.toContain('<details');
  });

  it('is no question when the search file would find a heading in its code', () => {
    // Without an empty line after the list, the parser of the search file still reads the block as part of the list.
    const answer = ':::question Why?\n  ```\n# secret\n  ```\n:::';
    expect(questionBlocks(`- a\n\n${answer}`)).toHaveLength(1);
    expect(questionBlocks(`- a\n${answer}`)).toEqual([]);
  });

  it.each(['', '> ', '- '])('does not hold another question after %j: the outer one stays text and the inner one counts once', (prefix) => {
    const markdown = [':::question Outer', 'prose', '', `${prefix}:::question Inner`, ...['text', ':::'].map((l) => prefix.replace('-', ' ') + l), '', ':::'].join('\n');
    expect(questionBlocks(markdown)).toEqual([{ question: 'Inner', html: shown(':::question Inner\ntext\n:::') }]);
    expect(shown(markdown)).toContain('<p>:::question Outer\nprose</p>');
  });

  it.each([
    ['plainly', ':::formula Title\n:::question Secret\ntext\n:::\n:::'],
    ['behind a code fence that a list holds', ':::formula Title\n- ```\n  x\n  ```\n\n:::question Secret\ntext\n:::\n\n```\n```\n:::'],
  ])('is not on the formula sheet when a formula holds it %s', (_name, markdown) => {
    expect(formulasOf(markdown)).toBe('');
    expect(questionBlocks(markdown)).toHaveLength(1);
    expect(shown(markdown)).toContain(':::formula Title');
  });

  it.each([
    ['a list', '- a\n- b\n'],
    ['a quote', '> a\n'],
    ['text', 'a\n'],
  ])('starts right below %s without an empty line', (_name, before) => {
    expect(questionBlocks(before + block)).toHaveLength(1);
    expect(shown(before + block)).toBe(shown(before) + shown(block));
  });

  it('works in a quote and with Windows line ends', () => {
    expect(questionBlocks(`> ${block.replaceAll('\n', '\n> ')}`)).toEqual(questionBlocks(block));
    expect(shown(block.replaceAll('\n', '\r\n'))).toBe(shown(block));
  });

  it('escapes HTML, refuses unsafe links and maths, and stays whole', () => {
    const attack = '</p></summary></details><script>alert(1)</script> <img src=x> [x](javascript:alert(1)) $\\href{javascript:alert(1)}{x}$ $</details>$ [ok](/en/courses)';
    const html = shown(`:::question ${attack}\n${attack}\n:::`);
    expect(html).not.toMatch(/<script|<img|<a href="javascript/);
    for (const tag of ['details', 'summary', 'div']) expect([...html.matchAll(new RegExp(`</?${tag}\\b`, 'g'))].map(String)).toEqual([`<${tag}`, `</${tag}`]);
    expect(html).toContain('<summary>Show the answer</summary>');
  });

  it('reads a very long lesson fast, also with many blocks that are refused', () => {
    const lessons = [block, ':::question Why?\ntext\n# Heading\n:::', ':::question Why?\ntext', `:::question ${'$ '.repeat(20)}\n${'> '.repeat(20)}text\n:::`, ':::question'].map((b) => `${b}\n\n`.repeat(2000));
    const start = performance.now();
    for (const lesson of lessons) questionBlocks(lesson);
    expect(performance.now() - start).toBeLessThan(15_000);
  }, 60_000);

  it.each([
    ['a quote', '> :::question Why?\n>\ttext\n>\n>\t- a\n> :::'],
    ['a list', '- a\n\n  :::question Why?\n  \ttext\n\n  \t- a\n  :::'],
  ])('lists text behind a tab in %s as text, not as code', (_name, markdown) => {
    const [question] = questionBlocks(markdown);
    expect(question?.html).toBe(shown(':::question Why?\ntext\n\n- a\n:::'));
    expect(shown(markdown)).toContain(question?.html);
  });

  it.each([
    ['tabs before a point', '- a\n\n  :::question Why?\n  - x\n    1. y\n    \t- z\n  :::'],
    ['a tab behind a point', '- a\n\n  :::question Why?\n  -\tx\n    - y\n  :::'],
    ['a tab in code', '- a\n\n  :::question Why?\n  ```\n  \tcode\n  ```\n  :::'],
    ['a short link', '- a\n\n  :::question Why?\n  [x][1]\n  :::\n\n[1]: /en/courses'],
  ])('looks the same outside its lesson with %s in a list', (_name, markdown) => {
    const [question] = questionBlocks(markdown);
    expect(question?.html).toContain('<details>');
    expect(shown(markdown)).toContain(question?.html);
  });

  it('keeps the levels of a list with tabs and spaces mixed on the formula sheet', () => {
    const markdown = '- a\n\n  :::formula Title\n  - x\n    1. y\n    \t- z\n  :::';
    expect(formulasOf(markdown)).toBe(':::formula Title\n- x\n  1. y\n      - z\n:::');
    expect(shown(markdown)).toContain(shown(formulasOf(markdown)).trim());
  });

  it('leaves a tab alone that stands at the start of a line of code', () => {
    const markdown = ':::question Why?\ntext\n\n```\n\tcode\n```\n\n\tcode\n:::';
    expect(questionBlocks(markdown)).toEqual([{ question: 'Why?', html: shown(markdown) }]);
    expect(shown(markdown)).toContain('<code>\tcode\n</code>');
  });

  it('stays text where the caller gives no language: exercises, exams, the tutor and widgets', () => {
    for (const markdown of [block, `:::formula Title\n${block}\n:::`]) {
      expect(renderMarkdown(markdown)).toContain(':::question What is');
      expect(renderMarkdown(markdown)).not.toMatch(/<details|<figure/);
    }
    expect(renderLesson(block).html).toBe(renderMarkdown(block));
  });
});
