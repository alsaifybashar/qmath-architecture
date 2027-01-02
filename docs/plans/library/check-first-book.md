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

## Moving figures (LIB-32)

Checked on 2027-01-02 by two agents that had built none of it, one for chapters 1 to 3 and one for chapters 4 to 7. They worked out the numbers of all 63 figures with fractions, sympy and numpy, and compared them at every step, in both languages, with the sentence, the computed text and the book's text around the figure. **No number, state or translation was wrong.** Four figures had a fault of meaning. All four are mended.

| Section | Figure | Worked out | Result |
|---|---|---|---|
| 1.1 | `solution-possibilities` | The lines meet at (−2, −1); parallel and equal lines can be reached | Right |
| 1.1 | `fig-three-planes` | Point (1, 1, 0); three parallel lines when there is no solution | Right |
| 1.2 | `sec-finding-solutions-3-7` | y = −1, x = 3 | Right |
| 1.2 | `sec-finding-solutions-3-9` | All 7 operations; (2, 1, −2) | Right |
| 1.4 | `thm-pivot-inconsistency` | Last row 0 0 0 −12/5, then 0 0 0 1 | Right |
| 2.1 | `js-linear-combs` | s = (2, 1) at the start | Right |
| 2.1 | `sec-vectors-lin-combs-4-5` | s = (4, 2), (5, 4), (−1, 1) | **Started at (0, 0), which Activity 2.1.11 asks for.** Starts at s = (2, 1) now |
| 2.2 | `sec-matrices-lin-combs-4-3` | Ax = (5, 6, 9) | Right |
| 2.2 | `sec-matrices-lin-combs-6-10` | AB = 0, B has rank 1 | Right |
| 2.3 | `js-span-1`, `js-span-2` | w = −2v in the first; s = (1, 2) and (2, 1) | Right |
| 2.3 | `sec-span-5-6.1` | Ranks 1, 2, 3; sum (1, 4, 0) | Right |
| 2.4 | `figure-span-plane` | w₃ = −2w₁ − w₂; with v₃ the determinant is 2 | Right |
| 2.5 | `sec-linear-trans-5-7` | A² = −I | Right |
| 2.6 | `js-matrix-mult` | The eight matrices of the activity | Right |
| 2.6 | `sec-transforms-geom-4-11` | Columns ±1/√2, then 0, 1, −1 | Right |
| 2.6 | `sec-transforms-geom-4-13` | diag(1, −1) and diag(−1, 1) | Right |
| 2.6 | `sec-transforms-geom-5-11` | The close-up and the shadow equal the composed moves | Right |
| 3.1 | `subsec-invertible-matrices-6` | AB = BA = I | Right |
| 3.1 | `example-inverse-augment-I` | Inverse with rows (−1, 2) and (1, −1) | Right; the book is not, see below |
| 3.2 | `sec-bases-5-3` | 2v₁ − 3v₂ = (1, −4) | Right |
| 3.2 | `proposition-coordinate-transform` | P(2, −3) = (1, −4) and back | Right |
| 3.3 | `js-rgb`, `js-ycbcr`, `sec-jpeg-4-6` | (220, 130, 60) is (148.9, −50.2, 50.7); (150, −50, 45) is (213.1, 135.1, 61.4) | Right |
| 3.3 | `js-fourier-0`, `js-fourier-3`, `js-fourier-7` | All eight components of each | Right |
| 3.3 | `sec-jpeg-5-14-1-1-2-8-1` | F₀ to F₇ and the largest distances | Right |
| 3.4 | `js-det` | The six matrices of the activity | Right |
| 3.4 | `sec-determinants-4-4` | 3, 0, −3 | Right |
| 3.4 | `fig-parallelogram-f` | 6 and 6 | Right |
| 3.5 | `example-col-basis` | v₃ = −2v₁ + v₂, v₅ = −2v₂ | Right; the book is not, see below |
| 3.5 | `sec-subspaces-6-3` | Null space t(−2, 1, 1) | Right |
| 4.1 | `js-eigen` | Eigenvalues 3 and −1; 2; none | Right |
| 4.1 | `fig-eigen-intro-2` | λ = 3 along (1, 1), −1 along (−1, 1) | Right |
| 4.2 | `sec-eigen-find-4-6` | (λ − 3)(λ + 1) | Right |
| 4.3 | `fig-eigen-diag-A` | PDP⁻¹ for both matrices | Right |
| 4.4 | `sec-dynamical-4-14` | λ = 1.3 and 0.5; x₆ ≈ (19.28, 9.67) | **Said 2 and 3 of the species, which the book counts in thousands.** Mended |
| 4.4 | `sec-dynamical-5-5` | Six types | **Started with the first matrix of Activity 4.4.4.** Starts with one of our own now |
| 4.4 | `fig-eigen-3d-saddle`, `fig-eigen-3d-spiral` | Coordinates after 4, 16, 8 and 22 steps; √0.89 ≈ 0.94 | Right |
| 4.5 | `sec-stochastic-4-3` | Limit 2000/3 and 1000/3 | Right |
| 4.5 | `sec-stochastic-4-13` | q = (0.2, 0.4, 0.4) | Right |
| 4.5 | `subsec-google-7` | Limit (4/9, 1/3, 2/9) | Right |
| 4.5 | `fig-google-reducible-box` | Limit (0, 0, 0, 0, 0.12, 0.24, 0.24, 0.40) | Right |
| 5.1 | `subsec-partial-pivot-16.2` | Every row of the elimination | Right |
| 5.1 | `example-LU` | L, U, c = (8, 3, 3), x = (2, −1, 1) | Right |
| 5.2 | `sec-power-method-4-4` | 2; 2.5; 2.8, towards 3 | Right; the book is not, see below |
| 6.1 | `fig-similar-vectors` | 11, 0, −3; 15.3° and 105.3° | Right |
| 6.1 | `sec-dot-product-5-11` | 11/4, then 5/3 | **Called 11/4 the objective, which the book defines with the centroids.** Mended |
| 6.2 | `example-orthog-comp-line` | Both dot products 0 | Right |
| 6.3 | `sec-orthogonal-bases-5-9`, `sec-orthogonal-bases-5-10` | b̂ = (4, 2) and (−2, −1); b̂ = (5, 2, 5), distance 3.354 | Right |
| 6.4 | `example-gram-schmidt` | w₂ = (−1, 2, 2), w₃ = (2, 2, −1) | Right |
| 6.5 | `fig-least-squares-def` | 14; 16/5 at b = 1/2, m = 7/10 | Right |
| 7.1 | `fig-diag-factors` | Each factor; the product is A | Right |
| 7.1 | `prop-variance-additivity` | 5 + 2.5; 6.545 + 0.955 | Right |
| 7.2 | `fig-quad-project` | 14/3, 9, 1/3 | Right |
| 7.3 | `sec-pca-4-7` | 27/28 and 1/2 | Right |
| 7.4 | `js-svd` | σ = 3 and 1 | Right |
| 7.4 | `sec-svd-intro-4-8` | √8 and √2; the product is A | Right |
| 7.5 | `sec-svd-uses-5-7` | Largest missing 72, 32, 12, 2, 0 | Right |

After the check the middle step of `fig-least-squares-def` was changed to y = 0.5x, where the sum is 5, so that the sum falls all the way. That number and the changed sentences were worked out by the agent that wrote them, not by the two checkers.

Left as it is: `sec-jpeg-5-14-1-1-2-8-1` shows F₀ from the start, which the activity above asks for together with F₁ to F₇. `sec-transforms-geom-4-13` starts with the identity matrix, which is the answer to the first, trivial question of Activity 2.6.12.

**Errors in the book itself.** The author's text is unchanged. Our figures use the right numbers.

| Place | Printed | Should be |
|---|---|---|
| Example 3.1.5 | 1 in the lower right corner of the inverse | −1 |
| Example 3.5.10 | Second basis vector (0, −1, 1) | (0, −1, −1) |
| Figure 3.3.15, caption | F₀ | F₇ |
| Section 5.1, partial pivoting | (1 − 0.0001)y = 2 − 0.0001 | 1 − 0.0002 on the right side |
| Example 5.1.4 | 0 in the lower right corner of E₁ | 1 |
| Example 5.2.3 | The factor 1/3, in three places | 1/2 |
| Activity 5.2.4 | x̄₂ = (1/m₂)x̄₁ | (1/m₂)x₂ |
| Example 7.1.8 | Both vectors are called u₁ | The second is u₂ |
| Example 7.2.9 | 3 in the upper right corner of A | 0 |
| Example 7.4.4 | AV = ΣU | AV = UΣ |

Not checked by the two: the picture itself in a browser, and what a student reaches by dragging between the steps.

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
9. Open 4.1. Press play under the first moving figure, drag its line back and forth, then drag the arrow. Does the page stay still?
10. Open 2.3 and turn the picture of space with its slider. Is it smooth, and are the names readable?
11. In 6.1, drag a center among the points. Is it easy to take hold of?
12. Scroll down and up in a section. Do the three icons go away and come back when you expect it?
