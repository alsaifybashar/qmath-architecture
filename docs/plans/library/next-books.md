# The books after the first

LIB-10, 2027-01-01. One chapter of Lebl's *Notes on Diffy Qs* was converted as proof, and the licence of each other book of [ADR-0067](../../architecture/adr/ADR-0067-library-of-open-textbooks.md) was read at its source.

## The trial

Chapter 0 (three sections, 239 formulas, four drawings) of edition 2026-12-11 converts, and `verify` finds no difference from the author's XML apart from two that `src/reasons.ts` explains. The checks of `test/books.test.ts` pass on it, except two that it skips there: the list of drawings in `library.css`, and interactive figures, of which it has none. It is not committed and not shown to students. Nobody has looked at it in the reader, on a phone or in the dark theme. To run it again, see [the importer's README](../../../packages/library-import/README.md#a-book-written-in-latex).

It worked because Lebl turns his LaTeX into PreTeXt with his own Perl script and publishes the pages. The same holds for his *Basic Analysis*. No other LaTeX book here was found to publish such pages.

What the trial does not prove:

- **Chapter 1 and later** have elements that chapter 0 has not: footnotes, tables with ruled cells, theorems and remarks, and two formulas with `\unitfrac[...]`, at which `convert` stops.
- **The drawings keep the author's colours.** They are `pdftocairo` files with a `<style>` block; `src/look.ts` refuses those. His dark blue, dark green and dark red have no colour of ours, and the owner approves a look.
- **`verify` needs the XML**, which is not published: someone runs the author's script, in a sandbox.
- **Lists in columns** become one column, and answers are folded as on his pages.

## Active Calculus, single variable

LIB-14, 2027-01-01. The whole book is converted: 57 sections and 325 drawings, 13.5 MB. The two books together take 27 MB of the 150 MB.

- **It is on `/library` as soon as it is merged**, as the first book is. The owner approved it on 2027-01-02.
- **The drawings keep the authors' colours**, on a white card in both themes. Their curves are pure blue, red and green, and their shaded solids have hundreds of shades, so a look of ours needs the owner's choice of colours.
- **The online exercises (WeBWorK) are links.** Most come from the Open Problem Library, whose licence (CC BY-NC-SA 3.0) does not allow commercial use.
- **Four pictures are links**: three screenshots of an applet and one photograph. No licence for them could be read.
- **The text was checked on 2027-01-02** by an agent that built none of it, with a script of its own: about 150,000 words, 18,524 formulas, 1,599 links inside the book and 325 pictures are as on the authors' pages. Nobody has proofread the mathematics.
- **Left as it is:** 7.2 says "at right" of Figure 7.2.4, which stands below on a phone; the number still names it.

## What every new drawing needs

The rules of `src/look.ts` follow the drawings of the first book. Look at each drawing of a new book in both themes:

- A line counts as slanted when its ends differ at all, so a line from x = 1 to x = 1.0001 makes its grid dark.
- A grid that students read is known by Austin's habits: an ID that ends in `-grid`, and a width of 1 or a `-square` path. Other grids can come out too strong or too pale.
- A new colour stops the converter, and so does a marker without `markerUnits="userSpaceOnUse"` or with a `viewBox`.

## Licences and ways

"Read" means that the page or file at the address was opened on 2027-01-01.

| Book | Licence, read at | Invariant sections, version | Way to convert | What stands in the way |
|---|---|---|---|---|
| Lebl, *Diffy Qs* | CC BY-SA 4.0 or BY-NC-SA 4.0: [LICENSE.md](https://github.com/jirilebl/diffyqs/blob/master/LICENSE.md) | – | Proved above | Colours, the rest of the elements |
| Lebl, *Basic Analysis* (two volumes) | The same two: [LICENSE.md](https://github.com/jirilebl/ra/blob/master/LICENSE.md) | – | As *Diffy Qs*; [pages](https://www.jirka.org/ra/html/) | Not tried |
| Active Calculus, single variable | CC BY-SA 4.0: [bibinfo.xml](https://github.com/active-calculus/active-calculus-single-mbx/blob/main/source/bibinfo.xml), [page](https://activecalculus.org/single/frontmatter-3.html) | – | PreTeXt, as the first book | Interactive figures and pictures of others not looked at |
| Active Calculus, multivariable | Two: a comment in [main.ptx](https://github.com/active-calculus/active-calculus-vector/blob/main/source/main.ptx) says BY-NC-SA, its licence text and the [page](https://activecalculus.org/multi/frontmatter-3.html) say BY-SA 4.0 | – | PreTeXt | Waits for the author's confirmation (ADR-0067 point 8). Also check that this repository is the source of the published book |
| Judson, *Abstract Algebra* | GFDL 1.2 or later: [frontmatter.xml](https://github.com/twjudson/aata/blob/master/src/frontmatter.xml). The repository's `COPYING` says 1.3 or later | None, no cover texts | PreTeXt; [pages](https://judsonbooks.org/aata/) | GFDL needs the licence text, a history and our copy (point 8); Sage and answers not looked at |
| Corral, *Vector Calculus* | GFDL 1.2 or later: `calc3book.tex` in the [source](https://www.mecmath.net/calc3book-1.0-src.tar.gz) | None, no cover texts | LaTeX route. Drawings in MetaPost and TeX | No pages of his. Code of the book may have its own licence: not checked |
| Hefferon, *Linear Algebra* | GFDL or CC BY-SA, as the reader chooses: [his licence page](https://hefferon.net/source.html) | **BY-SA 3.0 United States** there; the repository's [LICENSE](https://gitlab.com/jim.hefferon/linear-algebra/-/blob/master/LICENSE) still says 2.5. Use 3.0 US | LaTeX route. Drawings in Asymptote | No pages of his. Pictures of others not checked |
| Grinstead and Snell, *Probability* | GFDL: `front.tex` in the [source](https://math.dartmouth.edu/~prob/prob/prob.tar.gz), [page](https://chance.dartmouth.edu/teaching_aids/books_articles/probability_book/book.html) | Neither a version nor invariant sections are named | LaTeX route. Source of 2006, drawings in PostScript | The text quotes others "reprinted with permission" (a magazine among them); the GFDL does not cover those. Leave them out |
| OpenIntro statistics | CC BY-SA 3.0: [LICENSE.md](https://github.com/OpenIntroStat/openintro-statistics/blob/master/LICENSE.md) | – | LaTeX route. Figures made with R | Our title may not hold "OpenIntro" except as "Derivative of OpenIntro". Photographs of others (CC BY 2.0 in the chapter files) each need their credit |
| Brin, *Tea Time Numerical Analysis* | CC BY-SA 4.0: [COPYING.txt](https://github.com/lqbrin/tea-time-numerical/blob/master/COPYING.txt) | – | Source is LyX: export to LaTeX, then the route | **The code in the book is GPL.** Decide before converting whether it may stand in the text |
| *Introductory Physics: Building Models* | CC BY-SA: 4.0 in the [README](https://github.com/OSTP/PhysicsArtofModelling), 3.0 in `tex/Preface.tex` | Name 3.0, and ask the owner | LaTeX route. Drawings mostly from PowerPoint | Two versions. A NASA picture |
| Ellingson, *Electromagnetics* 1 | CC BY-SA 4.0: [record](https://vtechworks.lib.vt.edu/handle/10919/84164) and title pages | – | LaTeX route. Source: `LaTeX sourcefiles.zip` (56 MB) in the record, `.tex` modules and EPS drawings | Many figures are from others (CC BY-SA 3.0 and 4.0, CC BY 2.5, public domain): each needs its credit |
| Ellingson, *Electromagnetics* 2 | CC BY-SA 4.0 in the book; the [record](https://vtechworks.lib.vt.edu/handle/10919/93253) says 3.0 United States | – | As volume 1; source 14 MB | The same, and the two versions |

The schema (`src/schema.ts`) knows CC BY 4.0 and CC BY-SA 4.0. Add each other licence with the first book that needs it, after somebody has read it.

Not checked: pictures of others in any book beyond what the table says (chapter 0 of *Diffy Qs* has only the author's drawings), credits inside figure files, and whether the editions named here are the newest. Only the sources of Corral and Grinstead were unpacked; of Ellingson only the lists of files were read. No author was contacted.

## Tasks, in waves

One task per book. Each converts the whole book, passes the same checks as the first, and ends with a look at every drawing in both themes. None is shown to students without the owner's approval. The IDs are suggestions.

**Wave 22, pages exist**

| ID | Book | Also does |
|---|---|---|
| LIB-13 | Lebl, *Diffy Qs* | Colours for his drawings, approved by the owner; footnotes, tables, `\unitfrac[...]` |
| LIB-14 | Active Calculus, single variable | Credits for pictures of others |

**Wave 23, after LIB-13**

| ID | Book | Also does |
|---|---|---|
| LIB-15 | Lebl, *Basic Analysis* | Two volumes |
| LIB-16 | Judson | GFDL: licence text, history, our copy |

**Wave 24, the LaTeX route**

| ID | Book | Also does |
|---|---|---|
| LIB-17 | Hefferon | Chooses and proves one route from LaTeX to pages that `convert` and `verify` can read, with its drawings. Try one chapter first; split the task if the route is large |

**Wave 25, after LIB-17**

| ID | Book |
|---|---|
| LIB-18 | Corral |
| LIB-19 | Ellingson, volume 1 |
| LIB-20 | Ellingson, volume 2 |
| LIB-21 | OpenIntro statistics, under a title of ours |
| LIB-22 | Grinstead and Snell |
| LIB-23 | *Introductory Physics*, once the owner has chosen the version |
| LIB-24 | Brin, once the owner has decided about the GPL code |

**When the author has confirmed the licence**

| ID | Book |
|---|---|
| LIB-25 | Active Calculus, multivariable |

Before many books: the repository may hold 150 MB of them (ADR-0067 point 5), and the first takes about 13 MB. Measure after each, and move to `content-published` before the limit.
