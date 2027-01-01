# Check of the first book

LIB-09. *Understanding Linear Algebra* by David Austin, edition 2026-12-28, checked on 2027-01-01 by three agents that built none of it. Each used scripts of its own and a production build in Chromium. The API was a mock with the answers of `api.md`; the e2e tests in CI cover the real API and database.

## Result

- **Text:** no difference from the author's pages in the 43 sections, apart from those that the book's list of changes names.
- **Interactive figures:** no wrong calculation and no wrong drawing in the 15 figures. One message in 5.2 was wrong.
- **Use:** reading, marking and keyboard use hold. Pages hung when the sign-in service was down.
- **Repairs:** every fault named with a PR is fixed and was checked again, except the app's menu on paper (#577, open).
- **Not tested:** Safari, Firefox, real phones and real screen readers. See [What only the owner can test](#what-only-the-owner-can-test).

Nobody has proofread the mathematics of the book itself. The author's own mistakes that were found are listed in [`packages/library-import/README.md`](../../../packages/library-import/README.md#mistakes-in-a-book).

## Sections

Compared on screen with the author's page: 11,460 formulas, 349 links and 300 images, the numbers of theorems and figures, and the order of the blocks. "Right" is about the content; the last column is about how it was shown or found.

| No. | Section | Content | Fault, and the PR that fixes it |
|---|---|---|---|
| – | Colophon | Right | – |
| – | Dedication | Right | – |
| – | Acknowledgements | Right | – |
| – | Our goals | Right | – |
| 1.1 | What can we expect | Right | "Left" and "right" not true on a phone: Figure 1.1.11. #581 |
| 1.2 | Finding solutions to linear systems | Right | – |
| 1.3 | Computation with Sage | Right | – |
| 1.4 | Pivots and their influence on solution spaces | Right | Two rows of three matrices broke. #581 |
| 2 | Introduction | Right | – |
| 2.1 | Vectors and linear combinations | Right | "Left" and "right" not true on a phone: Figures 2.1.7, 2.1.22. #581 |
| 2.2 | Matrix multiplication and linear combinations | Right | – |
| 2.3 | The span of a set of vectors | Right | – |
| 2.4 | Linear independence | Right | "Left" and "right" not true on a phone: Figure 2.4.4. #581 |
| 2.5 | Matrix transformations | Right | "Left" and "right" not true on a phone: Figures 2.5.3, 2.5.10, 2.5.13. #581 |
| 2.6 | The geometry of matrix transformations | Right | "Left" and "right" not true on a phone: Figures 2.6.10, 2.6.13. #581 |
| 3 | Introduction | Right | – |
| 3.1 | Invertibility | Right | – |
| 3.2 | Bases and coordinate systems | Right | – |
| 3.3 | Image compression | Right | "Left" and "right" not true on a phone: Figures 3.3.7, 3.3.8. #581 |
| 3.4 | Determinants | Right | The numbers 1 to 5 stood far from their pictures. "Left" and "right" not true on a phone: Figures 3.4.3, 3.4.6. #581 |
| 3.5 | Subspaces | Right | "Left" and "right" not true on a phone: Figure 3.5.5. #581 |
| 4 | Introduction | Right | – |
| 4.1 | An introduction to eigenvalues and eigenvectors | Right | "Left" and "right" not true on a phone: Figure 4.1.6. #581 |
| 4.2 | Finding eigenvalues and eigenvectors | Right | – |
| 4.3 | Diagonalization, similarity, and powers of a matrix | Right | – |
| 4.4 | Dynamical systems | Right | "Left" and "right" not true on a phone: Figure 4.4.3. #581 |
| 4.5 | Markov chains and Google’s PageRank algorithm | Right | – |
| 5 | Introduction | Right | – |
| 5.1 | Gaussian elimination revisited | Right | – |
| 5.2 | Finding eigenvectors numerically | Right | The matrix in Exercise 2(c) was cut on a phone, and the keyboard could not scroll it. #581 |
| 6 | Introduction | Right | – |
| 6.1 | The dot product | Right | – |
| 6.2 | Orthogonal complements and the matrix transpose | Right | "Left" and "right" not true on a phone: Figure 6.2.3. #581 |
| 6.3 | Orthogonal bases and projections | Right | Index word "othonormal set" not found by its right spelling. "Left" and "right" not true on a phone: Figure 6.3.12. #581 |
| 6.4 | Finding orthogonal bases | Right | – |
| 6.5 | Orthogonal least squares | Right | "Left" and "right" not true on a phone: Figures 6.5.1, 6.5.11. #581 |
| 7 | Introduction | Right | – |
| 7.1 | Symmetric matrices and variance | Right | Figure 7.1.10: the row broke, so its arrows pointed at the wrong pictures. "Left" and "right" not true on a phone: Figure 7.1.2. #581 |
| 7.2 | Quadratic forms | Right | – |
| 7.3 | Principal Component Analysis | Right | "Left" and "right" not true on a phone: Figure 7.3.14. #581 |
| 7.4 | Singular Value Decompositions | Right | – |
| 7.5 | Using Singular Value Decompositions | Right | Index word "psuedoinverse" not found by its right spelling. #581 |
| A | Sage Reference | Right | – |

In the whole book: the list of changes did not say that Formla added interactive figures. #581

After the repairs all 43 sections were compared again. Only the words of 189 links to Sage cells had changed, and no block had another ID or text, so marks keep their places.

## Interactive figures

The numbers were worked out again with numpy and exact fractions, in 13 to 123 states of each figure and in both languages, and compared with the text beside it.

| Section | After | Numbers | Fault, and the PR that fixes it |
|---|---|---|---|
| 1.1 | `solution-possibilities` | Right | Started with the answer to the question above it. #581 |
| 2.1 | `js-linear-combs` | Right | – |
| 2.3 | `js-span-1` | Right | – |
| 2.3 | `js-span-2` | Right | – |
| 2.6 | `js-matrix-mult` | Right | The moved grid did not cover the picture for small or nearly singular matrices. #581 |
| 3.3 | `js-fourier-0` | Right | – |
| 3.3 | `js-fourier-3` | Right | Rounded numbers written with "=". #581 |
| 3.3 | `js-fourier-7` | Right | Rounded numbers written with "=". #581 |
| 3.3 | `sec-jpeg-5-14-1-1-2-8-1` | Right | Started with the numbers that the student is asked for, and did not say that its coefficients are not rounded. #581 |
| 3.4 | `js-det` | Right | The same grid fault as in 2.6. #581 |
| 4.1 | `js-eigen` | Right | Rounded numbers written with "=". #581 |
| 5.2 | `sec-power-method-4-4` | Right | Said "not on the same line" for v ≈ (1, 1) and Av ≈ (3, 3). #581 |
| 6.3 | `sec-orthogonal-bases-5-9` | Right | Started with the answer to the question above it. #581 |
| 6.3 | `sec-orthogonal-bases-5-10` | Right | Started with the answer to the question above it. #581 |
| 7.4 | `js-svd` | Right | Rounded numbers written with "=". #581 |

After the repairs the figures were checked again. In 4.1 all states were right. In 5.2, 5 of 1,350 random sequences of steps ended in a wrong message or a slightly wrong arrow, after some 20 to 60 clicks with a change of matrix between them: that is the precision of the computer's numbers, and it is left.

The author has 14 interactive figures in these sections. Each has a link to the author's page, also where we have a figure of our own.

## Use

| Checked | Result |
|---|---|
| Sign-in service, database and grader never answer | All 43 sections, the contents, the search and all 15 figures open, signed out and with a valid session. |
| Sign-in service down, access token expired | **Pages came after 25 s or not at all.** They come after about 1 s now. #580 |
| Slow 4G and a slow processor | Text after 5.5 to 6.2 s. |
| Fast scrolling on a slow processor | Longest stop 0.24 to 0.43 s, in 6.3. |
| Keyboard only | Holds. A chapter with focus could be hidden under the heading of the contents. #579 |
| 200 % text at 390 px | "Continue reading" was cut. #579 |
| Marks do not load | The page said so after 51 s. #579 |
| Search | Did not say that it covers headings and index words only. #579 |
| Printing | Menus and dark colours came on paper. #579, and the app's menu in #577 |
| Content security policy | Holds in every section and while using the figures. |
| 30 sections with 60 marks in one session | Memory stays at 5 to 8 MB. Back and Forward returned to the exact place 21 times out of 21. |
| Session ends while writing a comment | The comment stays in the tab and was saved after signing in again. |

## Known, and left as it is

- "Continue reading" opens the section at its top, not at the place where the student stopped. Going back, reloading and returning in the same tab do keep the place.
- Turning the phone and back moves the place by 100 to 220 px.
- With 200 % text the labels of the app's bottom menu run into each other. Passed on to the work on the menu.
- A change of language goes to the top of the section.
- On a phone held sideways, a figure's picture and its sliders do not fit on the screen together.
- `/notes` only says "Loading…" while the API does not answer.
- A screen reader may not read the label on the arrows of Figure 7.1.10 well.

## What only the owner can test

On an iPhone and, if possible, an Android phone:

1. Open 6.3 and scroll fast to the end. Does it stop, or show white areas?
2. Hold a finger on a word and drag the handles over a formula. Are our buttons clear of the phone's own menu?
3. Press Comment. Are the field and Save visible above the keyboard?
4. Drag an arrow in the figure in 6.3. Does the page stay still?
5. Lock the phone for a minute and return, then open the next section and go back. Is it the same place?
6. Set the largest text size on the phone. Look at the library and one section.
7. Turn on VoiceOver or TalkBack, go through a paragraph with a formula, and find "Mark this paragraph".
8. Turn on flight mode with a section open. Does the text stay, and is a new comment kept?
