# ADR-0058: The solution on request after a wrong answer

- **Status:** Accepted (2026-12-26). Point 1 was decided by the project owner *(PO)*; points 2 and 3 are details of the task that built it (LRN-43). Partly supersedes [ADR-0047](ADR-0047-final-answer-first-ai-grading-no-human-review.md) point 1 (the student sees the solution after every exercise attempt) and [ADR-0055](ADR-0055-free-practice-sets.md) point 2 (the solution at once), only for what the page shows.
- **Sources:** README §5.3, §5.6; api.md §4.3.

## Context
- The page put the whole solution below a wrong answer at once. The student read it before looking for the mistake, so a slip of the sign cost the exercise.
- Only the first attempt at an exercise is evidence for mastery (ADR-0055), so a second try changes no mastery value.

## Decision
1. **After a wrong answer the solution stays closed until the student asks for it** *(PO)*. The page has the result, a hint to look for the mistake, and the button "Show the solution".
2. **The same holds for an answer that cannot be read, and while an answer is being graded.** The page says during grading that the student can open the solution while waiting.
3. **The solution opens with the result** after a right answer, when the answer cannot be graded (`NOT_GRADED`), and for a question with two choices, where a second try only takes the other one.
4. **The API does not change.** Every submitted attempt still returns the solution, so it is one press away.
5. **This holds for exercises** in lessons, practice and the review. Exams do not change.

## Alternatives
- **Open the solution at once, as before.** One press less, but the student does not look for the mistake. Rejected.

## Consequences
- The solution is in the response of the server before the student opens it. That is fine: it is held back to help the student, not to keep it secret.
- Whether a student opened the solution is neither stored nor tracked, so we cannot see how often it is opened.
