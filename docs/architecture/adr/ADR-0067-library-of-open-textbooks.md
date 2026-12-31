# ADR-0067: A library of open textbooks that students read and mark

- **Status:** Proposed (2026-12-31). Accepted when the project owner merges it. Points marked *(PO)* were decided by the owner on 2026-12-31; the others are details of the plan the owner approved.
- **Sources:** SRS §1, §2.2; README §2, §5.2, §11.4, §11.5; `contracts/api.md` §4.2; ADR-0012, ADR-0060, ADR-0064.

## Context
- A lesson is short (about 7,000 characters) and shows no images. A student who does not understand a part has no place to study it in depth.
- A student can keep one note and one bookmark per lesson, but cannot mark a passage.
- Complete university textbooks exist under licences that allow a free copy with changes. Content has no field for a source or a licence today.
- SRS §2.2 asks for internally authored courses, and SRS §1 for learning content in English and Swedish.

## Decision
1. **A library beside the courses** *(PO)*. `/library` holds complete open textbooks that a student reads, highlights, comments and bookmarks. The text comes only from the chosen books. Courses stay internally authored; the library adds to them and replaces nothing.
2. **The books** *(PO)*: Austin, *Understanding Linear Algebra*, comes first. After it: Active Calculus (single and multivariable), Corral, Hefferon, Lebl (*Diffy Qs* and *Basic Analysis*), Brin, OpenIntro statistics, Grinstead and Snell, Judson, *Introductory Physics: Building Models*, and Ellingson's *Electromagnetics* 1 and 2.
3. **English books, Swedish interface** *(PO)*. A book is shown in its own language and says so. This is an exception to SRS §1 for the library only.
4. **The student launch waits for the first book** *(PO)*, not for the others.
5. **A book is static files in the repository**, under `apps/web/public/content/books/{bookId}/{edition}/`. They hold no personal data, the CDN serves them, and no module API is called to read a book. A book is at most 15 MB; above 150 MB in total the files move to the bucket `content-published`.
6. **Files of an edition.** `book.json` (title, authors, licence, source address, source commit or date, list of changes, chapters and sections), `search.json` (headings and index terms with the section and ID they lead to), `sections/{sectionId}.json` (`{id, number, title, html, blocks, figures}`), and `images/`. `html` is made by our converter from an allowlist of elements. Formulas stay TeX and are rendered by KaTeX in the browser, as in lessons; stored ready-made they would put a book above 15 MB. The converter proves that each one renders. Each paragraph keeps a stable ID. The details are in `docs/plans/library/format.md`.
7. **The converter stops, it never guesses.** An unknown element, a formula that does not render, a missing image, a broken reference or a missing licence is an error. For books made with PreTeXt it reads the pages that the author publishes, where numbers and references are resolved, and a separate check compares the result with the author's source. Hidden solutions stay hidden: we show what the author's page shows.
8. **Licences.** Each page of a book names the author, the licence, the source and what we changed. Texts under different licences are never joined into one. A book under the GFDL also gets the licence text, a history and a link to our copy. OpenIntro's name is not used as the title of our version. *Active Calculus: Multivariable* waits until its author confirms the licence in writing, because its source names both a free and a non-commercial one. The library is free; a price or copy protection needs a legal check and a new ADR.
9. **Interactive figures are ours and say so.** They stand beside the figure of the book, are widgets of `@qmath/render` with checked parameters, and take their numbers from the text around them. No outside script, frame or service is loaded.
10. **Marks belong to the content module.** `content.book_annotations` holds highlights, comments and bookmarks; `content.book_positions` the last section read in each book. A place is a paragraph ID and a character offset, where a formula counts as one character, with at most 500 characters of the marked text. When a new edition moves the text, the mark is found again by that text or listed as "the text has changed", and is never deleted for it. A mark is private: only its student sees it, it is in the data export, it is erased with the account, and it is never in an event, a log or an analytics call.
11. **Topics point to sections.** An author links a topic to at most five sections. Lessons, mistakes and practice then show "Read about this in the book".
12. **Menu.** The library is a tab on the phone, in place of the island, which moves under "More". The entry appears with the owner's approval of the first book.

## Alternatives
- **Link to the authors' sites.** No marks, no shared look, other sites learn about the student, and a site can disappear. Rejected.
- **Put the books into the CMS as lessons.** Lessons have a small size limit, no images and no source, and review per item does not fit a book that somebody else wrote. Rejected.
- **A module of its own.** Two tables and five routes that follow the lesson notes do not need another role, queue and flag. Rejected.
- **Show the authors' pages in a frame.** The CSP forbids it, and a student could not mark the text. Rejected.

## Consequences
- The launch moves until the owner has approved the first book.
- The repository grows by the text and images of each book.
- A new edition is a new conversion with a check of the marks, not an automatic update.
- Free-text comments are new personal data: export, erasure, retention, the DPIA and the privacy page name them.
- Selecting text on a phone needs a test on real devices.
