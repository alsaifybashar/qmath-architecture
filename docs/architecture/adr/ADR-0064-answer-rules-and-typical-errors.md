# ADR-0064: Answer rules, feedback on typical errors, and graphs that students build

- **Status:** Accepted (2026-12-30). Points marked *(PO)* were decided by the project owner; the others are details of the plan the owner approved. Extends ADR-0047 point 2 (the final answer is checked in code) and ADR-0049 (what an author writes with a question). Point 9 replaces ADR-0063 point 6 when its task is built, not before.
- **Sources:** SRS §2, §5; README §5.2, §5.3, §5.6, §9; `contracts/api.md` §4.2, §4.3, §4.11; ADR-0047, ADR-0049, ADR-0055, ADR-0058, ADR-0063.

## Context
- A student answers with an option, true/false, a number or one formula. A question whose answer is a vector or a matrix has to ask for one number of it ("What is z in the solution?"), so it tests a part of the skill.
- The grader compares formulas by value, so every equal form is right. That is the wrong test for an indefinite integral, where any letter may stand for the constant, and for an eigenvector or a basis, where many answers are right.
- A wrong answer gets "Not correct." and hints written for everyone. The author knows the usual wrong answers and has no place to write what went wrong in them.
- Many students do not write LaTeX. The text field refuses LaTeX, `√2` and `sin^2(x)`.

## Decision
### Before the launch *(PO: the launch waits for points 1 to 4)*
1. **An answer rule, not new question types.** A `symbolic` question may have an `answerRule` that says when two answers are equal. The answer stays a string, so drafts, exam saving, the queue and the export do not change. Without a rule a question behaves as before.
   - `antiderivative` with a variable: the derivatives are equal, and the answer has a free constant with any letter. An answer without the constant gets 0 points *(PO, 2026-12-26)* and the text that the constant is missing.
   - `matrix`: the same size, and equal values cell by cell. A vector is a matrix with one column.
   - `basis`: the columns span the same space as those of the key, and there are as many. An eigenvector is a basis with one column.
   - In a matrix `;` separates cells and `|` separates rows, so a decimal comma still works: `1;2,5|3;4`.
2. **Typical errors.** A question may have up to 5 wrong answers with a text in both languages. A wrong answer that equals one of them, by the same rule, gets that text as its `feedback`. For multiple choice it is the wrong option.
   - They are as secret as the key: no student route, bundle or running exam carries them. Exams show the text only after submitting.
   - The solution stays closed as ADR-0058 says.
   - Which error matched is not stored or sent as a field of its own. The "kind of mistake" waits for the DPIA (ADR-0063 point 8).
   - Finding the error must never cost the grade: when time runs out, the verdict stands without a text.
3. **Three ways into one field** *(PO)*: typed text, pasted LaTeX, or a visual editor. The browser turns all of them into the text that the grader reads, and the "read as" preview shows the result. Nobody has to know LaTeX.
4. **MathLive is the visual editor** *(PO: if it is easy to add)*. MIT licence, no `eval`, about 230 KB compressed, and it needs only the inline styles that the CSP already allows. It loads when a student chooses it, with fonts from our own site and no sounds. The text field stays the default and the fallback. The first step of its task is a test on a phone and with a screen reader; if that goes badly, it is left out and this point lapses.

### After the launch
5. **Students build a graph, they do not sketch it** *(PO)*. They place points, a line or a vector, and code checks each part within a tolerance. The same answer can always be typed as numbers, for students who cannot drag.
6. **JSXGraph draws what the present widgets cannot** *(PO: if it is easy to add)*: graph answers, vectors and planes in 3D, slope and vector fields. MIT licence, about 260 KB compressed, loaded only where it is used, inside `packages/render`. It calls `eval` for formulas given as text, which the CSP forbids, so it gets functions from our own `compile` (`packages/render/src/expr.ts`) and never text. Its first task proves that, and keyboard use, before anything is built on it. The present widgets stay.
7. **More rules:** a set of values in any order, an equation up to a factor, and conditions that an example must meet ("a function with f(0) = 1 and f'(0) = 0").
8. **Links to more help are picked by authors** *(PO)*: at most 5 per topic, with language and kind. They are plain links. Nothing is embedded, so no other site learns about the student before a click.
9. **"Strong" needs right first tries on two kinds of exercise** (calculate, explain, find the error, give an example, apply), where a topic has two kinds. The mastery number does not change.
10. **The tutor draws with widgets.** When it is switched on, it may write a widget definition, which `parseWidget` checks before it is drawn. It never supplies code. A faulty definition is left out, and the text stays.

## Alternatives
- **A question type per kind of answer.** Every place that switches on the type would change, with the contracts and the stored answers. Rejected.
- **AI compares the answer with the key.** Off until after the launch, costs money, and can be wrong where code is exact. Rejected.
- **Freehand sketches or photos of handwritten work** *(PO)*. A good sketch can be marked wrong, a keyboard cannot draw one, and photos need AI. Rejected.
- **The visual editor as the only field.** Larger download for all, slower for those who type, and nothing to fall back on. Rejected.
- **Part marks.** Every question still gives 1 point or 0.

## Consequences
- `content.questions` and `exams.question_bank` get two nullable columns each (expand only). The student sees only the size of the grid (`grid`), which says how large the answer is, and for `basis` also how many vectors it has.
- The grader refuses unknown fields, so it is released before the exams module sends new ones. `deploy.yml` already releases the grader first.
- A rule cannot be combined with tolerance or units. With random numbers only `antiderivative` works at first; the others and typical errors are refused there until a later task.
- An existing key with `+ C` keeps its old meaning until its author chooses the rule. The import warns about it.
- The tools help only when authors use them: whole vectors in place of one number, and typical errors for the exercises that students meet most.
