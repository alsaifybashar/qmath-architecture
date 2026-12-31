# File format of a book

The contract between the converter (LIB-01), the reader (LIB-02), the marks (LIB-05) and the figures (LIB-08). ADR-0067 points 5 to 7 decide it; this file gives the details. Change it only in a PR that changes both sides.

All files are UTF-8 JSON under `/content/books/`. Field names are exact. A field marked `?` may be missing; nothing else may.

## `index.json`

`{ "books": [{ id, edition, lang, title, authors: [string], subject, licence: { name, url } }] }`

`subject` is one of `linear-algebra`, `calculus`, `differential-equations`, `analysis`, `numerical-analysis`, `probability-statistics`, `abstract-algebra`, `physics`, `electromagnetics`. The reader translates it.

## `{bookId}/{edition}/book.json`

`{ id, edition, lang, title, authors: [string], subject, licence: { name, url }, source: { url, repository, commit, fetchedAt }, changes: [{ en, sv }], macros: { "\\name": "TeX" }, chapters: [{ id, number, title, sections: [{ id, number, title }] }] }`

- `edition` is made of `a-z`, `0-9`, `.` and `-`. `fetchedAt` is a date (`2026-12-31`).
- IDs of books, sections and blocks match `^[A-Za-z][A-Za-z0-9_.-]{0,127}$`. They are the author's IDs.
- `number` is a string and may be empty (preface). Text before the first section of a chapter is a section with an empty number.
- Appendices are chapters. `title` is plain text; a formula in it is written as readable text.
- `macros` are KaTeX macros, ready to pass on as they are.

## `{bookId}/{edition}/search.json`

`{ "entries": [{ kind: "heading" | "term", text, sectionId, anchor? }] }`

`text` is plain text without the number. An entry without `anchor` leads to the start of the section; the title of each section is such an entry.

## `{bookId}/{edition}/sections/{sectionId}.json`

`{ id, number, title, html, blocks: [string], figures: [{ id, number, caption }] }`

`sourceUrl` is not stored: the author's page of a section is `{source.url}{sectionId}.html`. `blocks` lists the IDs of all `data-block` elements in reading order. `html` does not repeat the title of the section. `caption` is plain text with its formulas as readable text.

## `html`

Only these elements: `p div section h2 h3 h4 ul ol li dl dt dd em strong code pre a img figure figcaption table thead tbody tr th td caption details summary blockquote br sub sup span cite`. No `style`, no event attribute.

| Markup | Meaning |
|---|---|
| `<p id data-block>` | A paragraph; also on `li`, `dt`, `dd`, `td`, `th`, `figcaption`, `pre` or `div` when text stands directly in it. Blocks never contain blocks. A mark refers to a block. |
| `<span class="bk-fx">TeX</span>` | A formula in the line. The content is escaped TeX without delimiters. |
| `<div class="bk-fx bk-display" id?>TeX</div>` | A formula on its own line, outside `p`, itself a `data-block`. `data-number` holds its number if it has one, without parentheses: `4.1.3`. |
| `<section class="bk-section" id>` | A part of the section; starts with `h2` or `h3`. |
| `<div class="bk-box" data-kind id>` | A numbered or titled unit. Its first child is `<p class="bk-box-title">` with label, number and title as the author shows them, for example "Definition 4.1.2." `data-kind`: `theorem` (also proposition, lemma, corollary, fact), `definition`, `example` (also question), `activity` (also exploration; a task "(a)" is an `activity` box inside its `activity` or `exercise` box), `exercise`, `proof`, `note` (also remark, aside, assemblage). |
| `<figure class="bk-figure" id>` | An image or table with its `figcaption`. |
| `<img src alt width height>` | `src` is relative to the edition folder: `images/x.svg`. `width` and `height` always: whole CSS pixels at which the author shows the image, at the normal text size. |
| `<details class="bk-more">` | What the author's page shows folded: a hint, an answer, the description of a figure. |
| `<div class="bk-row">` | Items side by side; the reader stacks them on a phone. |
| `<pre class="bk-code">` | Code, among it the former Sage cells. |
| `<p class="bk-cell"><a href="https://…" rel="noreferrer">` | An empty Sage cell of the author: a link to the place on the author's page where it works. Our words, so it is not a block and cannot be marked. |
| `<div class="bk-scroll">` | Around every table. |
| `<ol type start>` | `type` is `1`, `a`, `A`, `i` or `I`. |
| `<a href="/library/{bookId}/{sectionId}#{id}">` | A link inside the book. The reader puts the language in front. |
| `<a href="https://…" rel="noreferrer">` | Any other link. |

## Who does what

- The converter renders every formula once with the KaTeX version and options of the web app (`trust: false`, `strict: "ignore"`, a fresh copy of `macros` for each formula) but with `throwOnError: true`, and stops at the first that fails. It does not store the result: rendered formulas make a section about ten times larger (600 KB for section 4.1 of the first book).
- The reader renders formulas in the browser with KaTeX (`trust: false`, HTML and MathML) while it builds the page, each distinct one once.
- For a mark, a character is a character of the text of the block as shown; a whole `bk-fx` counts as one.
- `interactive.json` beside `book.json` is written by hand (LIB-08): `{ "figures": [{ after, widget }] }`, where `after` is the ID of a figure, box or block, and `widget` is a widget of `@qmath/render`.
