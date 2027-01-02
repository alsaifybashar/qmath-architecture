# Library import

A developer tool that turns the published pages of an open textbook into the files of the library ([ADR-0067](../../docs/architecture/adr/ADR-0067-library-of-open-textbooks.md), [format](../../docs/plans/library/format.md)). It is not part of the running app.

```sh
pnpm -C packages/library-import library fetch austin-linear-algebra    # pages, images and XML into .cache/ (git ignores it)
pnpm -C packages/library-import library convert austin-linear-algebra  # writes apps/web/public/content/books/
pnpm -C packages/library-import library verify austin-linear-algebra   # compares the result with the author's XML
```

- A book is described in `src/config.ts`: licence, source commit, the list of changes, the mistyped words of the index that the search has right, the https addresses tried by hand, and what is known about each picture that is not a drawing of the author.
- `convert` stops at anything it does not know, with the section and the ID. Add a rule only after you have looked at the author's page.
- `src/look.ts` gives each SVG drawing of the author the look of Formla, by one rule for all files: its colours, softer axes and grids, and larger heads at the ends of arrows, whose tips stay where they are. A slanted grid that students read, such as the combinations of two vectors, stays clear. It stops at a colour or a marker it does not know. Drawings whose colours are data stay as they are: they are in `dataColours` in `src/config.ts` and by name in `library.css`. In the dark theme `library.css` turns the same files around with a filter; if you change a colour, look at both themes.
- `verify` shares no code with the converter. A difference that is right as it is goes into `src/reasons.ts` with its reason. For a drawing it has its own table of colours: every place, label and number must be the author's, each colour must have kept its name, and no two of his colours may have become one in a drawing, neither in lines nor in areas nor between the two. It does not judge whether two colours are easy to tell apart: look at the drawings.
- `test/books.test.ts` checks every committed book in CI. The dependency on `@qmath/web` is there so that a change of the book files alone runs it.
- For a new edition, delete `.cache/{bookId}`, change `edition` and `commit`, and run the three commands. Then move `interactive.json` from the folder of the old edition to the new one and delete the old folder.
- A new edition can move the marks of students. A mark stores only its own words. Where the same words stand in several places, the words around them tell which one was marked, and those are only in the files of the old edition: take them from git. The reader never guesses; such a mark is listed without a place.
- `interactive.json` holds our interactive figures ([format](../../docs/plans/library/format.md)). It is written by hand, and `convert` never touches it. `test/books.test.ts` checks each widget, and that each `after` still names an element between the blocks. It cannot know whether the numbers in the text have changed: read the text around each figure again.

## Active Calculus

The same three commands with `active-calculus`. It differs from the first book in this:

- The WeBWorK exercises are made by a server from problems of others, most of them in the Open Problem Library (CC BY-NC-SA 3.0). Each is a link to the author's page; only the text around it is the book's.
- `authorColours`: the drawings keep the authors' colours on a white card, and `library.css` names the book. Our look has no colours for their hundreds of shades; a look is the owner's choice.
- `rasterAbove`: a drawing above this many bytes is stored as a picture of its points (WebP, three times its size). `verify` draws the author's file again and compares the points.
- A picture with `removed` is not read at all. A drawing that holds a photograph (`<image>`) is refused by the allowlist, so it is never taken for the author's.

## A book written in LaTeX

`lebl-diffyqs` is a trial of one chapter ([next books](../../docs/plans/library/next-books.md)). A book with `trial` in `src/config.ts` is written to `.cache/{bookId}/books/`, never to the app, and a link out of its chapters goes to the author's page.

The author publishes no XML (`xml.made`). His own Perl script makes it from his `.tex` files, which are code from outside: read it, then run it without a network and with only a copy of his files.

```sh
pnpm -C packages/library-import library fetch lebl-diffyqs
# In a new folder, put the .tex files and convert-to-mbx.pl of the commit in config.ts, then:
bwrap --unshare-all --die-with-parent --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --bind "$PWD" /work --chdir /work perl convert-to-mbx.pl
# Copy diffyqs-out.xml to packages/library-import/.cache/lebl-diffyqs/source/, then convert and verify.
LIBRARY_BOOKS="$PWD/.cache/lebl-diffyqs/books" pnpm exec vitest run test/books.test.ts   # from packages/library-import
```

## Pictures of others

The licence of a book does not always cover each picture in it. Look for a credit in the caption, and read the licence at its source. Keep a picture only if the licence clearly allows a copy, and then name its maker, licence and address in `credit`. If in doubt, set `removed`: the figure keeps its number, caption and description and gets a link to the author's page. `convert` stops at a picture that is not in the list.

## What `verify` does not compare

- The size of an image: it comes from the layout of the author's page, and the source has only some of the widths.
- Labels that PreTeXt writes, such as "Figure" and "Table", and the text of a link that PreTeXt makes, such as "Definition 4.1.2": the target of the link is compared.
- The words of links to interactive figures, left out pictures and empty cells: they are ours. The place they lead to is compared, except that two left out pictures in one figure lead to the same place.
- `search.json`, `blocks` and the order of chapters in `book.json`. `test/books.test.ts` checks that each entry has its place.
- In `figures[].caption`, spaces, brackets and raised or lowered signs in formulas.
- In the appendices with the answers of Active Calculus, the headings: the introduction, the numbers of the items and each answer are compared.
- The differences in `src/reasons.ts`.

## Mistakes in a book

The text is kept as the author wrote it, mistakes included, so that `verify` can compare it.

### Reported to nobody yet

`austin-linear-algebra`, edition 2026-12-28. Nobody has proofread the mathematics; these were found by chance.

| Section | ID | On the page |
|---|---|---|
| Acknowledgements | `frontmatter-6-5` | "coud" for "could" |
| 1.4 | `sec-pivots-4-8-1` | "that that" |
| 2.1 | `sec-vectors-lin-combs-3-6`, and a description in Exercise 2 | "the the" |
| 2.1 | Description of Figure 2.1.1 | "two unit" for "two units" |
| 2.3 | Exercise 11 | "had had" |
| 2.4 | Exercise 1 | "homogenous" for "homogeneous" |
| 2.5 | `sec-linear-trans-5-7` | "and and" |
| 2.5 | `sec-linear-trans-8-10-1-1-1-2-1` | "that that" |
| 2.5 | Description of Figure 2.5.13 | "points points" |
| 2.6 | `sec-transforms-geom-4-12-2` | The formula ends with two full stops |
| 2.6 | `fig-animate-closeup.1` | "our characters’ face" for "our character’s face" |
| 3.3 | `js-fourier-7.2` | The caption of Figure 3.3.15 says F₀; the formula in it and the figure are about F₇ |
| 3.3 | `fig-jpeg-fourier-basis-2-1-2-2-1`, `fig-jpeg-fourier-basis-2-2-2-2-1` | "fuunction" for "function", in the descriptions of the figure |
| 3.3 | `sec-jpeg-7-2-1-1-1-2-1` | "the the" |
| 4.1 | `subsec-eigen-use-14` | "matrix matrix" |
| 4.1 | `subsec-eigen-use-14.1` | c₁v₂ should be c₁v₁ |
| 4.3 | Text of 4.3.2 | "there is a such a basis" |
| 5.1 | `example-LU-2-3` | The last row of E₁ should be 0 0 1 |
| 5.1 | `subsec-partial-pivot-3-2` | The formula ends with ".," |
| 5.2 | `sec-power-method-4-4-5` | "are are" |
| 6.1 | A description of a figure | "preceeding" for "preceding" |
| 6.3 | `sec-orthogonal-bases-4-15`, term in the index | "othonormal set" for "orthonormal set" (right in the search) |
| 7.1 | `fig-variance-projection-2.1` | "deameaned" for "demeaned" |
| 7.3 | `fig-iris.2` | "Documetation" for "Documentation" |
| 7.4 | `example-svd-nonsquare-1-3-1` | Example 7.4.7 has Av₂ = 3u₁ and u₁ = (1, 0), which should be u₂ in both places |
| 7.5 | `sec-svd-uses-4-10` | "psuedoinverse" for "pseudoinverse" (right in the search) |
| Appendix A | `app-sage-reference-3-1-1-2` | "cellls" for "cells" |

`active-calculus`, edition 2026-12-30. Nobody has proofread it; these were found by chance.

| Section | On the page |
|---|---|
| Colophon | The description of the licence picture ends with "ADD ALT TEXT TO THIS IMAGE" |
| 6.4 | The credit of the photograph links to a page that is gone |

`active-calculus`, edition 2026-12-30. Found by the check of the text on 2027-01-02.

| Section | Place | On the page |
|---|---|---|
| 4.3 | Preview Activity 4.3.1 | The descriptions of the two applets have changed places |
| 6.2 | Descriptions of Figures 6.2.5 and 6.2.7 | r(x) and R(x) for r(y) and R(y), in the picture at right |
| Appendix C | Answer 1.2.5.9 | The table has g(−3.01) = −1 and g(−3.1) = −1; both should be 1 |
| Appendix C | `ez-6-2-7-2-1-1-1-1-1-1-1` | A point is printed as TeX, because the formula is not marked as one |
