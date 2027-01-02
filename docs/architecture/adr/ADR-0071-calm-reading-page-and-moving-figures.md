# ADR-0071: A calm reading page, and figures that move step by step

- **Status:** Accepted (2027-01-02). Points marked *(PO)* are the project owner's decisions, made on the plan and on the clickable mockup [calm-reader.html](../../plans/library/calm-reader.html); the others are details of the plan. Adds to [ADR-0067](ADR-0067-library-of-open-textbooks.md) and makes two exceptions to [ADR-0060](ADR-0060-student-app-design-v2.md), for the pages of a book only.
- **Sources:** README §5.2; ADR-0060, ADR-0067, ADR-0068.

## Context
- A section of a book stands inside the whole app: header, menu, a bar with six controls, a list of contents that is always there, hints about marks, a footer. The text is a small part of the screen.
- What the student looks for most, a heading of the section or a word of the book, takes scrolling or a way back to the library.
- Ten of the 32 main sections of the first book have an interactive figure of ours. They show a state, not how one state becomes the next.

## Decision
1. **The text stands alone** *(PO)*. On the page of a section the header, the menu and the footer of the app are hidden. Three icons lie over the page: Contents, Bookmark and Close. They go while the student scrolls down, and come back on the way up and with the keyboard. The question for consent is still shown.
2. **One panel holds the rest** *(PO)*: search in this book, the headings of the section, the chapters, the student's marks, the size of the text, and the ways to the rest of the app.
3. **Laws stand out** *(PO)*. Definitions and theorems have a tinted box. Examples, activities, exercises and notes have a label and no frame. Yellow stays the colour of the student's own marks.
4. **A title font and a wash of colour** *(PO)*. Titles use Newsreader (open licence, one file, hosted by us). Behind the top of the page lies a pale wash of four colours that fades into the plain page. Both are exceptions to ADR-0060 and are used nowhere else. Text on the wash has 4.5:1 in both themes, and a test checks it.
5. **A begun book opens where the student was**, from its card in the library.
6. **Figures move step by step** *(PO)*, in the way of the videos of 3Blue1Brown: the grid bends with the matrix, arrows grow from the origin, and the part of the formula that is at work has the colour of its arrow. The student plays, pauses, steps, and drags the movement back and forth.
7. **A figure is exact.** The picture is a function of the place in the movement, and each step ends on the exact values. Nothing moves before the student asks, no step takes more than 5 seconds, and with reduced motion the figure goes from step to step without moving.
8. **All of the first book** *(PO)*. Each main section gets a figure of this kind, except 1.3, which is about the Sage program.

## Not done
- **manim itself** *(PO)*. It makes video files and desktop windows with Python. A student cannot change a number in a video, and the result could not follow the theme, the language or a screen reader.
- **Search in the whole text**, and "Continue" at the exact paragraph: the server keeps only the section.

## Consequences
- On a wide screen another section takes two clicks instead of one, because the list of contents is not always there. A heading in the same section takes two clicks and no scrolling, and a begun book one click instead of three.
- The title font adds 57 KB, on these pages only.
- The text, the IDs of its blocks and the students' marks do not change.
