# Questions inside a lesson

For the maths teachers who write the course. A question in the text lets the student think before reading on: the page shows the question, and the answer opens when the student presses **Show the answer** (**Visa svaret** in Swedish). The rest of the lesson text is in the [authoring guide](authoring-guide.md#2-lesson-text).

## Write one

````text
:::question What is the derivative of $f(x) = x^2$ at $x = 3$?
The derivative is $f'(x) = 2x$, so

$$f'(3) = 2 \cdot 3 = 6$$
:::
````

- The question is on the first line and may contain maths. The answer is on the lines below: text, lists, tables, code and maths. The last line is `:::` alone.
- Put it anywhere in the lesson text, as many times as you want. Write it in both languages.
- It works in the lesson text only. In an exercise, an exam question or a step of a `steps` widget, students see `:::question` as text.
- The question and its answer are not on the formula sheet and cannot be found in the search.

Look at the preview. If it shows `:::question` as text, one of these is usually the reason:

| Problem | Do this |
|---|---|
| The question, the answer or the last line `:::` is missing | Add it |
| `:::Question` with a capital letter | Write `:::question` |
| The block is indented by four spaces or more | Start it at the beginning of the line, or in a list below the text of the point |
| A heading in the answer: `## …`, or a line of `---` or `===` right below text | Use **bold** text, or an empty line above the line |
| A widget, a formula block or another question inside, or a question inside a formula block | Put it before or after the block. Text that only mentions `{{widget:0}}` or `:::formula` counts too, except in a code block |
| A code block that starts on the line of a list point | Start the code on the next line, indented as the text of the point |
| A line of code that starts with `#`, in a question right below a list | Put an empty line between the list and the question |

In the live preview, an open answer closes when you change the text. For students it stays open.

## It comes back in the next lessons

At the end of a lesson, the section **Do you still remember?** (**Kommer du fortfarande ihåg?**) shows up to three questions, one from each of the nearest lessons before it, at most five lessons back. The page picks one question of each lesson at random. Premium lessons are left out. You do nothing for this, but the student then reads the question without its lesson:

- Name what you ask about. Write "What does the derivative of $f$ at $a$ tell you?", not "What does this tell us?" or "What happens in the graph above?".
- The answer must be clear without the lesson too.

## What makes a good question

- It asks about the idea that the lesson has just explained, or lets the student guess what comes next.
- The student can answer it in the head or in a line or two. Longer work belongs in an exercise.
- The answer says why, not only what. The student compares it with their own.
- Two or three in a lesson are enough.

## What to know

- **Never put the answer to an exercise or an exam question there.** The answer is in the lesson file, which every reader of the lesson can see without opening it.
- Nothing is checked, saved or counted. A question that should count is an [exercise](authoring-guide.md#3-exercises-and-exam-questions).
- On paper, only the answers that are open when the student prints are printed. Do not write "see the answer below" in the text.
- In a question or its answer, write a link in full, `[text](https://example.org)`. A short link such as `[text][1]` does not work everywhere.
