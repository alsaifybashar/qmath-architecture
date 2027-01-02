# Authoring guide: writing the launch course

For the maths teachers who write the course. Write the course as text files in the formats below, then import them in the admin console. The [sample course](sample-course/README.md) is four finished files: copy one and replace its text. Typing by hand in the CMS still works, for small changes.

The console follows your browser's language. This guide uses the English button names.

**Seven rules that save rework**

1. Write in a plain-text editor and save as `.txt` with the encoding UTF-8. Word processors change `"` and `-` into characters that the CMS and the grader do not accept.
2. Write every text in Swedish **and** English.
3. Keep each lesson under about 7,000 characters per language ([limits](#7-limits)). The console refuses to save a longer lesson and says how many characters to cut.
4. Decide the chapters, the lesson titles and their order before you import anything. You can change them later, but a new lesson title needs a new version in each language.
5. Make the [topic list](#1-what-the-course-consists-of), with a Swedish and an English name per topic, before you write questions.
6. Do not use images. Students would not see them. Use a [widget](#widgets) instead.
7. Use only the question types multiple choice, true/false, numeric and symbolic.

## 1. What the course consists of

| Part | What it is | Needed for launch |
|---|---|---|
| Course | A title in both languages. The description is optional, and students do not see it today | One |
| Chapter | A title in both languages and the lessons it holds. A lesson sits in one chapter. Students see lessons outside the chapters last, under the course title | Optional |
| Lesson | A title and a text in each language. Students see only the languages that are published | Every lesson published in both languages |
| Exercise | A practice question that belongs to one lesson. The solution opens by itself after a right answer. After a wrong one the student can open it. With only two options, such as true/false, it always opens | The CMS sets no minimum |
| Exam question | A question that an exam can draw. Students see its solution after they submit the exam | At least as many as the exam's number of questions |
| Exam template | The exam: title, time, number of questions, pass mark | One, if the course has an exam |

**Free lessons.** Every lesson you create in the console is free. At least one published lesson must be free, because the check after each release opens it (`SMOKE_LESSON_PATH`). Leave the **Premium** box empty on exercises, exam questions and exam templates: nothing is for sale at launch, so students could not open them.

**Topics.** Every exercise and exam question has 1 to 20 topics. They decide which questions an exam can draw, and they group a student's results and recommendations. Make one topic list for the whole course before you write questions. Give each topic a name in both languages, because the names are written for students:

| Swedish | English |
|---|---|
| Gränsvärden | Limits |
| Kontinuitet | Continuity |

- Refer to a topic by both names, spelled exactly as in the list. The import creates a topic whose names are new, so a misspelt name becomes a topic of its own: the import page marks every new one before you import.
- A topic name cannot contain ` / ` or `;`.
- A topic belongs to one course. It can be renamed, but not deleted.

**Topics that build on others.** A topic can have links to at most 10 earlier topics of the course. When a student finds both hard, "Study next" gives exercises on the earlier topic first. Nothing else changes: every topic stays open, and a student who manages the earlier topic never notices the link.

- Set a link only when a student **cannot do the later topic without the earlier one**, such as the chain rule without the derivative of $x^n$. That one simply comes first in the course is not a reason.
- Link to the nearest topic only. If C builds on B and B builds on A, C needs no link to A.
- Two topics cannot build on each other, also not through others.
- Links have no review step. They count when you save or import them, and reach a student at the next exercise or the next night.

**Topics in the textbooks.** A topic can point to at most 5 sections of the books in the library. Students then see "Read about this in the book" with links to them: below a lesson that has a published exercise on the topic, in practice on the topic and under the topic in "My mistakes". Never during an exam.

- Choose the section that explains the topic, not every section that mentions it. One or two are often enough.
- Search in the language of the book. The search looks in titles, headings and index terms.
- Links have no review step. Students get them a few minutes after you save.
- If a new edition of a book drops a section, students no longer see its link. The Content page then names the topic, and the topic form marks the section, so that you can choose another.
- On the dev site, Vercel may skip the build of the admin app when only a book has changed. The search then still finds the old edition. Redeploy `qmath-admin` in Vercel.

## 2. Lesson text

A lesson is Markdown with LaTeX maths. The lesson title is already the page heading, so start your own headings at `##`.

| You want | Write |
|---|---|
| Heading | `## Definition` |
| Bold, italic | `**bold**`, `*italic*` |
| List | `- point` or `1. step`, with an empty line before the list |
| Link | `[text](https://example.org)` |
| Table | `\| a \| b \|`, then `\|---\|---\|`, then one line per row |
| Maths in a sentence | `$x^2$` |
| Maths on its own line | `$$\int_0^1 x\,dx$$` |
| Several aligned lines | `$$\begin{aligned} a &= b \\ &= c \end{aligned}$$` |
| Swedish decimal comma | `$2{,}5$` |
| A dollar sign | `\$5` |
| A formula for the formula sheet | See [below](#formula-sheet) |
| A question whose answer the student opens | See [Questions inside a lesson](authoring-questions-in-lessons.md) |

The maths is LaTeX as [KaTeX](https://katex.org/docs/supported.html) supports it. TikZ does not work.

**These go wrong most often**

- `$ x $` stays plain text. Put no space just inside the dollar signs, and no digit right after the closing one.
- Inside `$$ … $$`, never leave an empty line, and never start a line with `+`, `-` or `=`. Keep the formula on one line if you are unsure.
- Outside maths, `a<b` is refused. Write `$a<b$`.
- In a table, `|` inside maths splits the cell. Write `\lvert x \rvert`.
- HTML tags, `<https://…>`, `\href`, `\url` and `\includegraphics` are refused.
- Titles are plain text: no Markdown or maths.

### Formula sheet

Each course has a formula sheet that students can print. Mark every definition or law that belongs on it:

```text
:::formula Chain rule
If $f$ and $g$ are differentiable, then

$$(f(g(x)))' = f'(g(x)) \cdot g'(x)$$
:::
```

- The title is required and may contain maths. The last line is `:::` alone. If the preview shows `:::formula` as text, the title or the last line is missing, or the block holds another formula or a widget.
- The lesson shows the formula in a box with its title. The sheet shows the same box under the lesson's title, in lesson order.
- Write the formula so that it can be read without the rest of the lesson. It cannot hold a widget or another formula: put them before or after it.
- In a formula, write a link in full, `[text](https://example.org)`. A short link such as `[text][1]` does not work on the sheet.
- Mark it in both languages. Each language has its own sheet.
- The sheet changes when a lesson in the course is published or unpublished. A course without marked formulas has no sheet. Formulas in premium lessons are not on it: the sheet only says that there are more.

### Widgets

Widgets are the only interactive or graphical content. In the lesson text, write `{{widget:0}}` as its own paragraph where widget 0 belongs. The widgets go in a separate field, as one JSON list. The first is number 0.

| Type | What it shows | Fields |
|---|---|---|
| `graph` | The curve y = f(x), alone or with up to 3 more curves, and a point that reads their values | `fn`; `xMin`, `xMax` (default -5 and 5); up to 4 `sliders`, each with `name`, `min`, `max` and optional `step`, `value`; up to 3 `curves`, each with `fn` and optional `label`; `yMin` and `yMax`, both or neither, so that the height stays while a slider moves; `at`, where the point starts (default no point); `intro`, a sentence above the graph in both languages, `{ "en": "...", "sv": "..." }`; `caption` |
| `surface` | The surface z = f(x, y), which can be turned | `fn`; `range` (default 3, at most 100); `caption` |
| `tangent` | The curve y = f(x) with a point the student moves, its tangent and the slope | `fn`; `xMin`, `xMax` (default -5 and 5); `at`, where the point starts (default the middle); `h`, the distance to a second point (default no second point); `caption` |
| `area` | The area between y = f(x) and the x-axis, split into rectangles whose sum is shown | `fn`; `xMin`, `xMax` (default -5 and 5); `from` and `to`, where the limits start (default `xMin` and `xMax`); `rectangles`, 1 to 100 (default 4); `caption` |
| `matrix` | What a 2×2 matrix does to the unit square, the base vectors and your own vectors, with the determinant | `matrix`: the two rows; `vectors`: up to 4 pairs; all numbers from -10 to 10; `caption` |
| `transform` | The same as `matrix`, also with the whole grid moved, the vectors movable and the area told | `matrix`, `vectors`; `basis`: two vectors whose grid is moved instead of the usual one, and the figure then calls its matrix M; `name`, another capital letter for the matrix; `line`, a direction like `[1, 1]` for a dashed line through the origin, such as a mirror; `names`, a letter for each vector instead of v₁, v₂; `columns`: `true` shows only the columns v₁ and v₂ and the determinant, without `vectors`, `basis` or `hideArea`; `intro`; `hideArea`: `true` leaves out the determinant and the area, for a text before determinants; `matrices`, `fixedMatrix`, `fixedVectors`, `range` (below); `story` (below); `caption` |
| `eigen` | v and Av, which the student moves until both lie on one line | `matrix`; `vector` (default `[2, 1]`); `power`: `true` gives a button for one step of the power method instead of the turn; `intro`, in both languages as in `graph`, takes the place of the sentence that tells what to try; `matrices`, `fixedMatrix`, `fixedVectors`, `range` (below); `story` (below); `caption` |
| `singular` | A unit vector x and Ax, with the largest and the smallest length of Ax | `matrix`; `matrices`, `fixedMatrix`, `range` (below); `story` (below); `caption` |
| `combination` | av + bw, tip to tail on the grid of v and w | `vectors`: two pairs; `weights` (default `[1, 1]`); `weightNames` (default `["a", "b"]`); `hideSpan`: `true` leaves out what the span is and whether v and w are linearly dependent, for a text that asks it; `intro`, `fixedVectors`, `range` (below); `story` (below); `caption` |
| `projection` | The projection of b onto a line or, in space, onto a line or a plane | `vector`: 2 or 3 numbers; `onto`: 1 vector, or 2 in space; `names` (default `{ "p": "p", "a": "a" }`); `angle`, if `true`, shows the dot product and the angle of two vectors in the plane instead, and `names` can then also have `b`; `intro`, `fixedVectors`, `range` (below); `story` (below); `caption` |
| `fourier` | Values and the sum of their first cosine terms | `values`: 2 to 16 numbers; `terms`, how many at the start (default 1); `caption` |
| `cosine` | One vector of the cosine basis and its weight F | `term`, from 0; `size`, how many components (2 to 16, default 8); `value` of F, from -2 to 2 (default 1); `caption` |
| `shift` | What A − λI does to the plane, with det(A − λI), while λ moves | `matrix`; `lambda`, where λ starts (default 0); `min` and `max`, whole numbers (default -5 and 5); `story` (below); `range`; `caption` |
| `orbit` | x₀, Ax₀, A²x₀ … as dots on a path, in front of the paths of other starts, and which of the six types the system is | `matrix`; `start`; `steps`, 1 to 30 (default 10); `matrices` (below); `third`, a number that multiplies a third coordinate: the picture is then one of space and `start` has three numbers; `degrees`, how far that picture is turned (default 330); `intro`, `story`, `fixedVectors`, `range` (below); `caption` |
| `network` | Places that pass on what they have along arrows, step by step | `names`: 2 to 8, each one or two letters or digits; either `matrix`, one row for each place where each column adds to 1, or `links`, for each page the numbers of the pages that it links to, which then get equal parts; `start`, an amount for each place; `steps`, 1 to 30 (default 10); `intro`, `story` (below); `caption` |
| `rows` | Row operations with exact fractions; with two unknowns each row is also a line that moves | `matrix`, up to 6 rows of whole numbers or fractions like `"-1/3"`; `right`, how many columns stand right of the bar (default 1); `names` of the unknowns, and then the equations are written out; `intro`; `story` (below), which only a system of two equations in two unknowns can do without; `range`; `caption` |
| `space` | Vectors and what they span, or planes and what they share, in a picture of space that turns | either `vectors`, up to 5 like `{"name": "v₁", "at": [1, 2, -1]}`, or `planes`, up to 3 like `{"name": "P₁", "equation": [1, 1, 1, 2]}` for x + y + z = 2; with vectors also `sum`, the name of their combination, and `weights`; `hideSpan`; `degrees`, from 0 to 359 (default 330); `intro`, `story` (below); `range`; `caption` |
| `pose` | The character of section 2.6, moved by a 3×3 matrix with the last row 0, 0, 1 | `move`, the two first rows; `intro`, `story` (below); `range`; `caption` |
| `colour` | A color and its coordinates, with sliders | `models`: `rgb`, `ycbcr` or both (default `["rgb"]`); `at`, the coordinates in the first of them; `intro`; `caption` |
| `data` | Points in the plane with the clusters of k-means, a line fitted with its squares, or the variance along a direction | `points`, 2 to 12 pairs; and one of `centers`, 2 or 3 pairs, `line`, the pair b and m of y = b + mx, and `degrees`, from 0 to 180, for which each coordinate of the points adds to 0; `intro`, `story` (below); `range`; `caption` |
| `rank` | A matrix built from the terms σuvᵀ of its singular value decomposition, beside what is still missing | `values`, 1 to 5 singular values, the largest first and from 1 to 999; `left` and `right`, for each value the vectors u and v with 2 to 5 numbers, each 1 long and orthogonal to the others; `intro`, `story` (below); `caption` |
| `steps` | A worked example, shown one step at a time | `steps`: 1 to 30 texts of at most 2,000 characters; `caption` |

- `fn` is a formula, not LaTeX, of at most 200 characters. Write every `*`: `2*x`, not `2x`.
- `fn` accepts `+ - * / ^ ( )`, `pi`, `e`, `sin cos tan cot arcsin arccos arctan sinh cosh tanh sqrt abs exp ln lg log floor ceil`. `asin acos atan` mean the same as `arcsin arccos arctan`.
- Write `lg(x)` for the logarithm with base 10 and `ln(x)` for the natural one. Avoid `log(x)`: it has base 10 here, but in an answer key it is the natural logarithm. A base of your own, `log(8, 2)`, works only in answer keys.
- In `graph`, `curves` use the same `x` range and the same sliders as `fn`. Each curve has its own line pattern and colour, and a legend names it by its `label`, or by its formula without one. A `label` is plain text of at most 40 characters, without `$`. Two curves cannot have the same name.
- With `at`, the student moves `x` with a slider and reads the value of each curve, or that a curve has no value there. It also says "no value" where rounding leaves less than three decimals, as in `(sin(x+h)-sin(x))/h` with an `h` as small as 0.000000000001.
- All curves share one y range. A curve may be cut off at the top or bottom so that the flattest curve still shows: next to a pole, or when it is more than 1000 times as high. Any other curve is shown whole, also when the flattest one then looks like a straight line. An arrowhead at the edge then shows where the point is. Choose `xMin` and `xMax` so that the important part shows.
- In `tangent` and `area`, `fn` uses only `x`.
- In `tangent`, `area` and `matrix`, the student moves the point, the limits, the number of rectangles or the four matrix entries with sliders. They need no `sliders` field.
- `tangent` says that the slope is not defined at a corner, a jump, a gap, or where the formula stops having values, such as `sqrt(x)` at 0.
- With `h`, `tangent` also draws a second point on the curve at `x + h` and the secant, the line through both points. The student moves `h` with a slider from `-|h|` to `|h|`, starting at your `h`, and reads the slope of the secant beside that of the tangent. `h` is a number other than 0, at most the width of the graph, `xMax - xMin`. It may be negative. With `h`, `fn` has at most 192 characters.
- There is no secant at `h` = 0, where the curve has no value at one of the points, when `x + h` is outside the graph, or when rounding would spoil the slope. The text then says why. A jump between the points does not stop the secant.
- In `area`, each rectangle is as high as the curve at its middle. Area below the x-axis counts as negative. The limits must lie between `xMin` and `xMax`.
- From `transform` to `rank`, a field that is not in the table is an error. `range` is how far the picture goes in each direction, a whole number from 1 to 20 (default 5), and the vectors you give must lie inside it. `matrices` holds up to 8 ready-made matrices to choose from. `fixedMatrix` and `fixedVectors`, if `true`, keep the student from changing the numbers or the vectors. With `fixedMatrix`, `matrices` must also hold `matrix`, or the student could not choose it again.
- `story` turns a figure that has this field into an explanation in 2 to 12 steps. The student plays it, steps, or drags a line back and forth. Each step has `say`, one sentence in both languages as in `intro`, and what the picture then shows. What a step leaves out stays as it was. The first step is the start.
- What a step can name: `matrix` in `transform`; `vector` and `matrix` in `eigen`; `direction` in `singular`, which is made 1 long; `weights` and `vectors` in `combination`; `vector` and `degrees`, from 0 to 359, in `projection`; `lambda` in `shift`; `k`, how many steps of the system are done, in `orbit` and `network`, and also `start` and `degrees` in `orbit`; in `rows` one operation, `swap: [1, 3]`, `scale: [2, "-1/3"]` or `add: [2, -2, 1]` for −2 times row 1 added to row 2, and `pivots`, if `true`, to mark the pivot positions (the first step has no operation); `show`, the names that are in the picture, `weights`, `equations` and `degrees` in `space`, and also `at`, a new place for each vector, `span`, the names whose span is drawn, and `complement`, `true` or `false`, for its orthogonal complement; `move` in `pose`; `centers`, `line` or `degrees` in `data`; `k` in `rank`.
- `"apply": true` in a step of `eigen` or `singular` lets A bend the grid and carry the vector to its image. `"drop": true` in `projection` draws the way from b down to p. In `data`, `"join": true` draws the way from each point to its center and tells the clusters, and `"drop": true` moves the points down to the line. They belong to their own step only. The image, or p, is hidden until the first of these steps is done, so that the figure does not start with its answer. Without such a step it shows from the start. The first step has neither. `drop` comes once, and a step without `apply` stands between two steps with it, so that the grid can go back.
- In an `eigen` with `power`, the step after `"apply": true` gives the new `vector`, which is Av divided by a number. In `space`, what is spanned cannot change while `complement` is shown, and a vector that is not shown needs the weight 0.
- An `eigen` with a `story` has no button that turns v around, because the steps do that.
- A slider name is one lowercase letter, not `e`, `x` or `y`.
- A `caption` has at most 300 characters. Captions and steps may contain Markdown and maths.
- In the JSON, write every backslash twice: `$\\frac{1}{2}$`.
- Give each language its own widget list, with translated captions and steps.
- The live preview says what is wrong with a widget. The import checks widgets too, but saving by hand and publishing do not, so always look at the preview.

An example of a function with its derivative, and one of each of the other three:

```json
[
  { "type": "graph", "fn": "x^3 - 3*x", "xMin": -2.5, "xMax": 2.5, "at": 1,
    "curves": [{ "fn": "3*x^2 - 3", "label": "f'(x) = 3*x^2 - 3" }],
    "caption": "Where is the derivative $0$, and what does the curve do there?" },
  { "type": "tangent", "fn": "x^3 - 3*x", "xMin": -3, "xMax": 3, "at": 2,
    "caption": "Where is the slope $0$?" },
  { "type": "area", "fn": "x^2", "xMin": 0, "xMax": 3, "from": 0, "to": 2, "rectangles": 4,
    "caption": "More rectangles bring the sum closer to $\\frac{8}{3}$." },
  { "type": "matrix", "matrix": [[2, 1], [0, 1]], "vectors": [[1, 2]],
    "caption": "The determinant is the area of the moved square, negative when the square is flipped." }
]
```

Two tangents with a secant. In the first, the slope of the secant approaches 2 from both sides. In the second, it is 1 for every `h` above 0 and -1 for every `h` below 0, so there is no tangent at the corner:

```json
[
  { "type": "tangent", "fn": "x^2", "xMin": -1, "xMax": 3, "at": 1, "h": 1,
    "caption": "Move $h$ towards $0$ from both sides. Which number does the slope of the secant approach?" },
  { "type": "tangent", "fn": "abs(x)", "xMin": -2, "xMax": 2, "at": 0, "h": 1,
    "caption": "Compare the slope of the secant for $h > 0$ and for $h < 0$." }
]
```

### Lesson file

One file per lesson, with both languages and then the lesson's exercises in order ([question file](#question-file)). [lesson-1.txt](sample-course/lesson-1.txt) is a complete one.

````text
=== Lesson ===
Title (sv): 1.2 Gränsvärden
Title (en): 1.2 Limits
Chapter (sv): Gränsvärden och kontinuitet
Chapter (en): Limits and continuity

=== Body (sv) ===
Ett gränsvärde beskriver vad $f(x)$ närmar sig när $x$ närmar sig $a$.

{{widget:0}}

=== Widgets (sv) ===
[
  { "type": "graph", "fn": "a*sin(x)", "xMin": -6, "xMax": 6,
    "sliders": [{ "name": "a", "min": 0, "max": 3, "value": 1 }],
    "caption": "Ändra $a$ och se på höjden." }
]

=== Body (en) ===
A limit describes what $f(x)$ approaches when $x$ approaches $a$.

{{widget:0}}

=== Widgets (en) ===
[
  { "type": "graph", "fn": "a*sin(x)", "xMin": -6, "xMax": 6,
    "sliders": [{ "name": "a", "min": 0, "max": 3, "value": 1 }],
    "caption": "Change $a$ and watch the height." }
]
````

- Section lines (`=== … ===`) and field names are always in English.
- The chapter and the widget sections are optional. A chapter is found by both names, or created when both are new.
- Start the file names with a number, such as `01-limits.txt`: files are imported in name order, and lessons keep that order.

## 3. Exercises and exam questions

Both have the same fields.

| Field | Rule |
|---|---|
| Question (Swedish, English) | Required. Markdown and maths. No widgets |
| Answer key | Required. One key for both languages |
| Solution (Swedish, English) | Required in both languages before publishing. Markdown and maths, no widgets, at most 20,000 characters per language |
| Topics | 1 to 20. Required for exercises too |
| Lesson ID, position | Only in the form, for exercises. In a file, exercises belong to the file's lesson and keep the order of the file |
| Hints (Swedish, English) | Optional, at most 3. Markdown and maths, no widgets and no `{{...}}`, at most 2,000 characters each. Every hint needs both languages |
| Answer rule | Optional, for symbolic only: `antiderivative`, `matrix` or `basis`. It says when an answer is right ([Answer rules](#answer-rules)) |
| Typical errors | Optional, at most 5, for multiple choice, numeric and symbolic: a wrong answer with a text in both languages ([Typical errors](#typical-errors)) |

**Hints** help a student who is stuck. The student opens them one at a time, before or after answering, and it costs no points. Start with a small push, such as which rule to use, and never give the answer away. They appear in exercises, practice and reviews. An exam never shows them, also when the same question is used in both.

### Question types

Every type below gives 1 point or 0 points. There are no part marks.

| Type | At launch | The student | Answer key in a file |
|---|---|---|---|
| `mc` multiple choice | Yes | Picks **one** option | The correct option, exactly as written: `$2x$` |
| `tf` true/false | Yes | Picks true or false | `true` or `false` |
| `numeric` | Yes | Types a number | A number with a decimal point: `2.5` |
| `symbolic` | Yes | Types an expression | An expression as plain text: `3*x^2`. With an [answer rule](#answer-rules) also `x^2/2 + C`, or a matrix: `1;2\|3;4` |
| `aiGraded` | **No** | Writes free text | – |

`aiGraded` needs the AI tutor, which is off at launch, so do not use it for exercises or for exams ([launch checklist](launch-checklist.md) row 2.16). Rewrite "show that …" as a question with a final answer that the other types can check.

**Multiple choice**

- 2 to 10 different options, one per line, at most 64 characters each. LaTeX code counts.
- The options are the same in both languages, so use numbers and formulas. If the options need words, write them as A, B, C in the question text in each language, and use `A`, `B`, `C` as options.
- Exactly one correct option. The console refuses a key with more.
- The key must match the option exactly. In a file, copy the option. The form in the console wants a list with every backslash twice instead: the option `$\frac{1}{2}$` has the key `["$\\frac{1}{2}$"]`.
- Options are shown in the order you write them.

**Numeric**

- The student can type `2,5` or `2.5`, but not `1/3`. If the exact answer is a fraction or a root, use `symbolic`.
- Always set a **tolerance**, unless the answer is a whole number. It is the largest allowed difference: key `3.14` with tolerance `0.01`. An answer exactly on the limit, here `3.13` or `3.15`, is right.
- **Units** is optional, at most 32 characters. If you set it, the student must type exactly that text, for example `m/s`. State the unit in the question.
- Say in the question how many decimals you want.

**Symbolic**

The grader compares values, so every equivalent form is right: `(x+1)^2` and `x^2+2x+1` are equal. It also means that it cannot require a simplified or factorised answer.

| Works | Does not work |
|---|---|
| `2x`, `2*x`, `2·x`, `2×x`, `x(x+1)`, `x*y` | `xy` (write `x*y`) |
| `x^2`, `x²`, `x³`, `sin(x)^2` | `x2`. In a key also `sin^2(x)`, `sin²(x)` and `x⁴` (write `x^4`) |
| `sqrt(2)`, `1/2`, `0.5`, `0,5` | `1//2`. In a key also `√2` and `\frac{1}{2}` |
| `pi`, `π`, `2πr`, `e^x`, `exp(x)` | `pir` (write `pi*r`) |
| `x-1`, also with the long minus `−` | |
| `ln(x)`, `ln x`; `log(x)` is **also** the natural logarithm | `sinx`, `ln x^2` (write `ln(x^2)`) |
| `lg(x)` is the logarithm with base 10; `log(8, 2)` has base 2 | `lg(8, 2)`, `log(8,2)` (put a space after the comma), `log(x, 2,5)` and `lg(2,5)` (write `2.5`) |
| `arctan(x)` or `atan(x)`, `cot(x)` | `arccot(x)` |
| `abs(x)` | `\|x\|` |
| `e^(2x)`, `e^2*x` | `e^2x` |
| `x^2*e^x`, `x^2 e^x`, `x^2 y` | `x^2y`, `e^2 x`, `e^k t`, `e^x sin(x)` (write the `*`, or brackets around the exponent) |
| `10000` | `10 000` (read as 10 times 0), `10,000` (read as 10) |
| `1/(2x)`, `1/2*x` | `1/2x` |
| `x^(1/2)`, `(x^3)/2`, `x^2/2` | `x^1/2`, `x^3/2`, `e^x/2` (the grader divides the whole power) |
| `3` | `x = 3`, `x > 3`, two answers: `1,2` is the number 1.2 |

- Functions: `sin cos tan cot arcsin arccos arctan sinh cosh tanh exp ln log lg sqrt abs`. `asin acos atan` mean the same as `arcsin arccos arctan`.
- A variable is one letter. Capitals matter: `C` is not `c`. Tell the student which letters to use, for example "use $C$ for the constant".
- A key holds one answer. Ask one question for each value, or ask for a vector or a matrix with the [answer rule](#answer-rules) `matrix`.
- Without an answer rule, a constant is a letter like any other: `arctan(x)+K` is not equal to the key `arctan(x)+C`, and `arcsin(x)+C` is not equal to `-arccos(x)+C`. For an antiderivative, set the rule `antiderivative`. The console warns about a key with `+ C` and no rule.
- An unreadable **key** makes every student's answer count as unreadable. The import and the form in the console refuse most of them, and keys that can be read in two ways, and say which part to correct. They do not find all (`x+` passes). After publishing, type the key as a student and check that it is marked right.
- Rounded decimals are wrong: `1.4142` is not `sqrt(2)`.
- Without an answer rule, avoid keys with `ln` of a square, another power or a product of variables: the grader also tests negative $x$, so `ln(x^2)` and `2*ln(x)` do not count as equal.
- Leave out **Tolerance** and **Units**: with either of them, also a tolerance of 0, the grader cannot read any variable. The import and the form refuse them. An older question that still has them cannot be published again: open it in the question bank, empty both fields, save, and publish the new version.
- Leave **Symbolic form** empty in the form. If you fill it in, the grader compares with it instead of the answer key.
- While the student types, the page draws the formula as the grader reads it, or names the part that cannot be read. Buttons under the field write powers, roots, fractions, brackets and π. They write `^`, `sqrt()`, `/` and `pi`, as in the left column above; what the student types on the keyboard must follow the table too. Only a student can also type `√2`, `√(x+1)`, `sin^2(x)` and `x⁴`, or paste LaTeX such as `\frac{x^{2}}{2}`: the page turns it into the left column. What can be read in two ways, such as `√2x`, it refuses, and it asks for brackets. The page does not say how to write a formula, so show the format in the question: "Write for example `3*x^2`".

### Answer rules

Without a rule, a symbolic answer is right when it has the same value as the key. Three kinds of question need another rule. In a file, write the line `Answer rule:`; in the form, choose it in the list **Answer rule**.

| Rule | Use it when you ask for | Key | An answer is right when |
|---|---|---|---|
| `antiderivative x` | An indefinite integral in $x$, or all functions with a given derivative | `x^2/2 + C` | Its derivative is the same, and it has a constant. Any letter will do, and `arcsin(x)+C` is as right as `-arccos(x)+C`. Without a constant it is wrong, and the student is told so |
| `matrix` | A matrix, a vector or a point | `1;2\|3;4` | It has the same size, and every cell has the same value |
| `basis` | A basis of a plane, a null space or an eigenspace | `1;0\|0;1\|1;1` | It has as many vectors, and they span the same space |

- Leave out `Tolerance` and `Units`, and leave **Symbolic form** empty. A cell with rounded decimals is wrong, so ask for exact values.
- With [random numbers](authoring-random-numbers.md), only `antiderivative` works so far.

**Antiderivative**

- Write the variable of the integral as one letter after the rule: `antiderivative t` for $\int \cos t\,dt$. The key must hold that letter. `e` cannot be the variable.
- Say in the question that the constant is needed: "Write $C$ for the constant". A number is no constant: `x^2+5` is wrong.
- **Write logarithms in the key without `abs`:** `ln(x) + C`, `x*ln(x) - x + C`. Then answers with and without absolute value are right, also `ln(3x) + C`. The key `x*ln(abs(x)) - x + C` makes `x*ln(x) - x + C` wrong, because the grader then also compares them for negative $x$. The grader cannot require an absolute value: if it matters, ask about it in a multiple-choice question.

**Matrix, vector and basis**

- `;` stands between the cells of a row, and `|` between rows. The matrix with the rows 1 2 and 3 4 is `1;2|3;4`. The column vector $(1, 2, 3)$ is `1|2|3`, and the row vector is `1;2;3`. At most 5 rows and 5 columns, as many cells in every row, and no cell empty.
- In a basis, each vector is a **column**: `1;0|0;1|1;1` holds the vectors $(1, 0, 1)$ and $(0, 1, 1)$.
- The student is told the size of the answer. So a matrix question gives away the number of rows and columns, and **a basis question gives away how many vectors the basis has**. If the dimension is what you want to test, ask for it in a question of its own, before the basis.
- Each cell of a matrix follows the table for symbolic keys above, also with letters: `2*x;1|0;x^2`.
- Each cell of a **basis** is a number, and the console reads it more strictly than the grader reads an answer. This goes for the key and for the typical errors:

  | Write | Not |
  |---|---|
  | `2*sqrt(3)`, `2*pi` | `2sqrt(3)`, `2pi` |
  | `pi` | `π` |
  | `0.5` or `0,5` | `.5` |
  | `2^2` | `2²` |
  | `-1`, with an ordinary minus sign | `−1`, with the long one |
  | `ln(8)/ln(2)` | `log(8,2)`, where the comma is read as a decimal comma |

- The vectors of a basis key cannot be zero or depend on each other.

### Typical errors

A typical error is a wrong answer that you expect, with a text. A student who gives that answer reads your text instead of "Not correct.". It gives no points, and nothing tells the student that the error was expected. In an exam, the text is shown with the result.

- **Say what went wrong, not the answer.** Good: "You have differentiated the outer function. What does the chain rule say about the inner one?" Not good: "Wrong, it is $2x\cos(x^2)$." An exercise can be tried again.
- Write the text in Swedish and English, at most 500 characters each. Markdown and maths, no widgets and no `{{...}}`.
- Write the wrong answer as you would write the key: for multiple choice one of the wrong options, exactly as written; for numeric a number with a decimal point; for symbolic an expression, and with `matrix` or `basis` one with cells. A matrix of the wrong size works too, such as the transpose.
- **Numeric:** the number is in the unit of the question, and written without it. For the key `9.81` in `m`, the error `981` is the answer 981 m. An answer of 981 cm has the wrong unit, and is not this error.
- **The first match counts.** Answers are compared in the order you write them: with the same rule as the key, and for numbers with the same tolerance. If two errors lie so close that their tolerances overlap, a student between them gets the text of the first one. Put the more specific error first.
- A typical error that has the same value as the key never shows, because the answer is right. The console refuses one that is written as the key is, but it cannot see that `x+x` equals `2*x`.
- With the rule `antiderivative`, the constant does not count in a typical error: `2*x` also matches the answer `2*x+C`. You need no error for a forgotten constant, because the student is told about it anyway.
- A question with random numbers cannot have typical errors yet.
- Typical errors are as secret as the key until a student gives that answer.

### Question file

In a lesson file, each exercise is an `=== Exercise ===` section after the lesson text. Exam questions go in a file of their own, as `=== Exam question ===` sections with the same fields ([exam-questions.txt](sample-course/exam-questions.txt)).

````text
=== Exercise ===
Type: numeric
Topics: Gränsvärden / Limits; Kontinuitet / Continuity
Question (sv): Beräkna $\lim_{x \to 1} \frac{x^2-1}{x-1}$.
Question (en): Calculate $\lim_{x \to 1} \frac{x^2-1}{x-1}$.
Answer key: 2
Hint 1 (sv): Vad händer om du sätter in $x = 1$ direkt?
Hint 1 (en): What happens if you put in $x = 1$ directly?
Hint 2 (sv): Faktorisera täljaren.
Hint 2 (en): Factorise the numerator.
Solution (sv): Faktorisera: $\frac{(x-1)(x+1)}{x-1} = x+1$. När $x \to 1$ blir gränsvärdet $2$.
Solution (en): Factorise: $\frac{(x-1)(x+1)}{x-1} = x+1$. When $x \to 1$, the limit is $2$.

=== Exercise ===
Type: mc
Topics: Gränsvärden / Limits
Question (sv): Vad är $\frac{1}{4}+\frac{1}{4}$?
Question (en): What is $\frac{1}{4}+\frac{1}{4}$?
Options:
$\frac{1}{2}$
$\frac{1}{8}$
Answer key: $\frac{1}{2}$
Solution (sv): $\frac{2}{4} = \frac{1}{2}$.
Solution (en): $\frac{2}{4} = \frac{1}{2}$.

=== Exercise ===
Type: symbolic
Topics: Integraler / Integrals
Question (sv): Beräkna $\int \cos(2x)\,dx$. Skriv $C$ för konstanten, till exempel `x^2+C`.
Question (en): Calculate $\int \cos(2x)\,dx$. Write $C$ for the constant, for example `x^2+C`.
Answer key: sin(2x)/2 + C
Answer rule: antiderivative x
Typical error 1: 2*sin(2x) + C
Typical error 1 (sv): Du har multiplicerat med den inre derivatan. Derivera ditt svar och jämför.
Typical error 1 (en): You have multiplied by the inner derivative. Differentiate your answer and compare.
Solution (sv): $\sin(2x)$ har derivatan $2\cos(2x)$, så en primitiv funktion är $\frac{\sin(2x)}{2}$.
Solution (en): $\sin(2x)$ has the derivative $2\cos(2x)$, so an antiderivative is $\frac{\sin(2x)}{2}$.
````

- `Options` is for mc only. `Tolerance` and `Units` are for numeric only, and optional.
- `Random numbers` is optional, for a numeric or symbolic question. Write one number on each line, such as `a = 2 to 9`, before the solutions. Then `{{a}}` in the texts shows the number, and the answer key is an expression such as `3*a^2`. The rules are in [Random numbers in questions](authoring-random-numbers.md). A file can have at most 10 such questions, exercises and exam questions together.
- `Difficulty` is optional, for an exercise only (an exam question refuses it): `easy`, `medium` or `hard`, in one language for both. It comes before the solutions. Without it an exercise counts as `medium`. Students never see it. [How to choose](#difficulty-of-an-exercise).
- `Hint 1`, `Hint 2` and `Hint 3` are optional, and come before the solutions. Each needs `(sv)` and `(en)`, and Hint 2 needs Hint 1.
- `Answer rule` is optional, for symbolic only: `antiderivative x`, `matrix` or `basis`, in English for both languages. It comes before the solutions.
- `Typical error 1` to `Typical error 5` are optional, and come before the solutions. `Typical error 1:` holds the wrong answer, and `Typical error 1 (sv):` and `Typical error 1 (en):` the text. All three are needed, and error 2 needs error 1.
- Questions, options, hints and solutions can continue on the next lines. A line that starts with a field name and a colon, such as `Units:`, is read as that field, also in the middle of a text: reword it. The import reports it when the field is already there, or when `Random numbers`, `Options`, `Tolerance`, `Units`, `Answer rule`, `Difficulty`, a hint or a typical error comes after a solution. Otherwise only the list on the import page shows it.
- The same question text cannot be used twice in a course, in either language.

#### Difficulty of an exercise

Choose the level by how many steps a student needs and how new the idea is, not by how long the text is:

| Level | Steps | The idea |
|---|---|---|
| `easy` | One or two | Seen in the lesson, used the same way as in its example |
| `medium` | Three or four | Seen in the lesson, in a new setting or with two ideas together |
| `hard` | Five or more | New to the student, or needs an idea from an earlier lesson |

When unsure, leave it out: the exercise counts as `medium`. The level is the same in both languages, and in the CMS form it is a list under the topics. Students never see a level, so do not write "hard" in the question. Adaptive practice uses it later to choose between exercises.

### Topic section

A `=== Topic ===` section says which earlier topics a topic builds on (section 1). It can stand in any file and repeat, and it needs no lesson, so you can keep the topic list of the whole course in a file of its own.

````text
=== Topic ===
Topic: Kontinuitet / Continuity
Builds on: Gränsvärden / Limits

=== Topic ===
Topic: Derivata / Derivatives
Builds on: Gränsvärden / Limits; Kontinuitet / Continuity
````

- `Topic` holds one topic, and each topic has one section in a file. `Builds on` holds up to 10, with `;` between them.
- New names create topics, as in a question.
- The line `Builds on:` **replaces** the links that the topic has. Leave it empty to remove them. Without the line, the topic keeps its links.
- A file with only topics can be changed and imported again, as often as you like.

### Exam

- Write separate questions for the exam. **Use as exam question** on an exercise lets students see the answer beforehand, because exercises show their solution.
- An exam draws its questions at random from the course's published exam questions, in random order. No question may depend on another.
- The template needs: a title in both languages (include the course name, because students see all exams in one list), 1 to 240 minutes, 1 to 100 questions, and a pass mark from 1 to 100 percent.
- Imported exams draw multiple choice, true/false, numeric and symbolic questions. In the form, tick those four under **Question types**: with nothing ticked, AI-graded questions could be drawn too.
- Give no topic to draw from the whole course. With topics, a question qualifies if it has at least one of them.

The exam is a file of its own ([exam.txt](sample-course/exam.txt)). The pass mark is a percentage without the % sign. `Topics` is optional.

````text
=== Exam ===
Title (sv): Analys 1: prov
Title (en): Calculus 1: exam
Minutes: 30
Questions: 5
Pass mark: 50
````

## 4. Put it into the CMS

With two or more active admin accounts, you need **two people**: nobody can approve a version that they saved themselves. Every active admin account counts, whatever its roles. Both people need the roles `cms-editor` and `cms-reviewer`, because a reviewer without `cms-editor` cannot open the content. The maintainer adds the accounts.

While there is only **one active admin account**, that person can approve their own versions, with no waiting time (ADR-0054). Nobody else checks the maths then, so go through section 5 yourself before you press **Approve**. The two-person rule returns as soon as a second account is active.

### Import the files

1. **Course.** Content → **New course**, with both titles. The files do not hold the course title.
2. Press **Import files** under the course and choose the `.txt` files, several at a time if you like.
3. **Read the list.** For each file it shows the lesson, every question with its type, options, answer key with its rule, typical errors, tolerance and unit, the exam's settings, every chapter and topic that is **new**, and what each topic of a `Topic` section builds on. Compare the keys and tolerances with what you wrote. A new topic that you did not expect is a misspelt name: correct the file and choose it again. Topics cannot be deleted later.
   A file can also have a yellow box **Look at this**, for a key with `+ C` and no answer rule. The file can be imported anyway.
4. **Correct the errors.** Each one names its line. The import stops before the first file with errors, so that the lessons keep their order. Correct that file, or choose only the others.
5. Press **Import files**. Each file is imported whole or not at all, in name order. The import stops at the first file that is refused and says which files remain. What is already imported stays.
6. **Look at the lessons.** Open both previews of each lesson. The import reports maths that students would see as plain text, such as `$ x $`, but it cannot see whether a formula is the right one.
7. Follow the link to [review and publish the course](#publish-a-whole-course). Everything imported is a draft, except what topics build on: that counts as soon as the file is imported.

- A file is refused if the course already has its lesson title, exam title or one of its questions, in either language. So such a file cannot be imported twice, and an import cannot change what is there: edit that in the CMS. The links between topics are the exception: a [Topic section](#topic-section) replaces them, also in a second import.
- A chapter or topic must match in both languages. If only one name matches, or the languages are swapped, the console shows both, and you correct the file.
- Lessons in the wrong order can be moved on their own pages.

### Write or change by hand

1. **Chapters and topics.** Open **New chapter** or **Topics** under the course. To say what a topic builds on, save it first, open it in the list and tick the earlier topics. In the same form you search the textbooks and add the sections that explain the topic. Chapter titles and topic names have no review step, so check them before you publish.
2. **A lesson.** Open **New lesson** under the course, enter both titles and choose the chapter. The lesson page opens. The Content page lists every lesson of the course in order.
3. **Lesson text.** On the lesson page, choose the language, change the body and the widgets, check the live preview, write a change note and press **Save draft**. Each save is a new version in one language.
4. **An exercise.** On the Content page, press **New exercise** next to the lesson and fill in the form.
5. **An exam question or exam template.** Press **New exam question** or **Exam templates** under the course.

If a save is refused, the console names each field that is wrong, and what you typed stays in the form. The reason is in English, except for the key, tolerance and units of a symbolic question, the answer rule and the wrong answers of typical errors. The "go wrong" lists above explain the most common ones.

### Publish one item

Draft → **Submit for review** → In review → **Approve** → Approved → **Publish** → Published.

- The author submits. The other person approves or rejects, and publishes. A sole admin does all the steps.
- Approve, reject, publish and unpublish each ask for a new code from the authenticator app.
- A lesson is approved and published once per language. An exercise, exam question or exam template has one row per language, but one press handles both.
- Publish one version of a lesson at a time, lowest version number first. Wait until the history shows it as *Published* before you publish the next.
- Publish the lessons first, then the exercises, the exam questions and last the exam template. Students cannot start the exam before enough exam questions are published.
- Publishing takes up to a minute or so, and the student page can lag a few minutes more. The item page says whether publishing is running, is done or failed, and why it failed. The version stays *Approved* after a failure: fix the cause and publish it again.
- The comments on a rejected version are not shown in the console. Tell the author directly.

### Publish a whole course

On the Content page, press **Review and publish the course** under the course. The page lists the newest version of everything that still needs a step, in publish order: lessons, exercises, exam questions, exam templates.

1. Choose the next step at the top: **Submit for review**, **Approve** or **Publish**.
2. Tick the versions, or tick the box in the table head for the whole page (40 at a time). Before you approve, open the link under **Check** on each row: a lesson's preview, a question with its answer key and rule, hints, typical errors and solutions in both languages, or an exam's settings. Approving means that you have checked the content (section 5).
3. Enter one code and press the button. Submit needs no code. One code covers every ticked version.
4. Read the result. One refused version does not stop the others, and each refusal says why. What was not reached stays ticked: press again with a new code.

- A lesson publishes one language at a time. The second one waits, still ticked: press **Publish** again when the first is live.
- After **Publish**, the page shows what is running, live or failed, and updates by itself for five minutes. A failed version stays in the list, so you can tick it again.
- Wait until the exam questions are live before you publish the exam templates.

## 5. What the reviewer checks

**Lesson**, in each language:
- [ ] The preview shows every formula, table and widget. No red text, no loose `$`.
- [ ] Both languages say the same thing, and mark the same formulas for the formula sheet.
- [ ] No images.

**Question:**
- [ ] The type is not `aiGraded`, and **Premium** is empty.
- [ ] The answer key is right, and the solution reaches the same answer in both languages.
- [ ] No hint contains the answer key or the last step to it, and the hints say the same in both languages.
- [ ] The answer rule fits the question: `antiderivative` when any constant is right, `matrix` for cells, `basis` when several bases are right.
- [ ] Each typical error is wrong, and its text says what went wrong without giving the answer, the same in both languages.
- [ ] Multiple choice: exactly one correct option, and the key matches it exactly.
- [ ] Numeric: tolerance, decimals and unit are set and stated in the question.
- [ ] Symbolic: the key uses only the "works" column, and the question shows how to type the answer.
- [ ] The Swedish question text looks right. The saved preview shows only the English one. To check it, open an edit form, paste the Swedish text into a solution field, look at the live preview, and leave without saving.

**After publishing,** as a student in both languages:
- [ ] Open the lesson. Answer each exercise once right and once wrong.
- [ ] Take the exam once, and open its solutions.
- [ ] Give the maintainer the address of one lesson for `SMOKE_LESSON_PATH`: `/en/courses/<course ID>/lessons/<lesson ID>`.

## 6. Correct something after publishing

The published version stays live until the new one is published.

| To correct | Do this |
|---|---|
| Lesson text | On the lesson page, press **Edit from this version** at the newest version in that language. The empty editor you first see is a new draft, not your text. Save, review and publish. Do the other language too |
| Exercise or exam question | Question bank → **Edit question**. The list shows the newest 20; press **Older** for the rest. Save, then review and publish every item it is used as |
| Order of exercises | Edit the question and set **Position**. The first exercise in a lesson has position 0. It applies as soon as you save. Exercises with the same number are shown oldest first, so you may have to renumber the others too. Ignore the new draft that the save creates |
| Exam template | **Exam templates** → **Edit exam template**. Save, review and publish |
| Course title | **Edit course**. Students see it the next time a lesson in the course is published |
| Chapters | **Edit chapter** on the Content page: titles, place and lessons. Students see it the next time a lesson in the course is published |
| Order of lessons | Open the lesson, then **Edit title and place**. The first lesson has place 1, and the others are renumbered. Students see it the next time a lesson in the course is published |
| Lesson title | Open the lesson, then **Edit title and place**. Then save, review and publish a new version in each language: students see the old title until then |
| Something that must disappear now | **Unpublish** on its page. This takes down both languages. To bring it back, save a new version and publish it |
| Topics of a question | **Edit question**, tick the right topics and save. Then review and publish every item it is used as. Results that students already have stay on the old topic |
| Topic name | Content page → **Topics** under the course → the topic, then **Save topic**. The new name is published with the next lesson, exercise or exam question |
| What a topic builds on | Content page → **Topics** under the course → the topic: tick or untick the earlier topics, then **Save topic**. It needs no publishing |
| The textbook sections of a topic | Content page → **Topics** under the course → the topic: search and **Add**, or **Remove**, then **Save topic**. It needs no publishing |
| Question type | Not possible in the console. Create a new item and unpublish the old one, or ask the maintainer |

A correction does not change results that students already have. Nothing can be deleted, only unpublished.

## 7. Limits

| What | Limit |
|---|---|
| Lesson, per language | About 7,000 characters, widgets included. To count exactly: title + text + widgets, plus one extra for each backslash, `"` and line break, must stay under 8,500 |
| Widgets | 50 per lesson |
| Lesson, chapter, topic and exam titles | 200 characters |
| Course title, description | 200 and 2,000 characters |
| Solution | 20,000 characters per language |
| Multiple-choice options | 2 to 10, at most 64 characters each |
| Symbolic answer key | 500 characters |
| Matrix or basis | 5 rows and 5 columns |
| Typical errors | 5 per question, 500 characters per language |
| Topics | 1 to 20 per question. A topic builds on at most 10 others and points to at most 5 sections of textbooks |
| Change note | 1 to 500 characters |
| Exam | 1 to 240 minutes, 1 to 100 questions |
| Import file | 500 kB, 100 exercises, 100 exam questions and 50 different topics. At most 10 questions with random numbers, exercises and exam questions together |

If a lesson is too long, split it into two lessons.

---

*For maintainers: checked against `main` `1cee537`, and chapters, lesson order and topics against the changes that added them. Update this guide when these change: `apps/admin/features/cms/`, `packages/modules/src/content/` (`admin/`, `publisher/bundle.ts`), `packages/modules/src/exams/domain/grading.ts`, `packages/render/src/`, `services/grader/api/grade.py`.*
