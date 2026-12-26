# ADR-0055: Practice sets are free and are solved as single exercises

- **Status:** Accepted (2026-12-26). Point 1 was decided by the project owner *(PO)*.
- **Sources:** README §5.3, §5.6; api.md §4.2, §4.3, §4.6; ADR-0047, ADR-0049.

## Context
- `POST /adaptive/v1/practice-sets` asked for Premium and returned IDs for `POST /exams/v1/exams`, which refuses `practiceSet`. No screen used either.
- Every attempt at an exercise returns the solution (ADR-0047), so only the first attempt is evidence for mastery. "Study next" did not know what was attempted, and kept recommending a solved exercise that could change nothing.

## Decision
1. **Practising weak topics is free for every student** *(PO)*. `POST /adaptive/v1/practice-sets` has no tier check. A premium exercise still needs the entitlement.
2. **A set is a list of single exercises, not an exam.** Each is answered through `POST /exams/v1/exercises/{exerciseId}/attempts`, with feedback and the solution at once. There is no clock and no score for the set.
3. **`practiceSet` on `POST /exams/v1/exams` stays refused** and is marked `deprecated`.
4. **Unattempted exercises come first.** Adaptive keeps the IDs of the exercises a student has attempted, from `exercise.attempted`. A set puts the others first and says how many there are. A weak topic recommends only an unattempted exercise; with none left it gives no recommendation, so new lessons can come up. A due review may repeat an exercise.
5. **Only a first attempt is evidence for mastery.** A repeat changes no mastery value. It does mark the topic as practised, so a review that was done is no longer due.
6. **Content decides what the student can open.** Adaptive does not know which exercises are premium: `content.published` does not say, and it also depends on the lesson. `GET /content/v1/exercises?ids=` returns the text of the exercises in a set and leaves out the ones the student cannot open. The page asks for more IDs than it shows, so a set is rarely short.

## Alternatives
- **Practice as an untimed exam attempt.** It needs a duration rule, a pass mark and an `exam.graded` without a template, and it holds the solution back until the end. Rejected.
- **A premium flag on `content.published`.** It goes stale when the lesson's flag changes, and content must check on read anyway. Rejected.
- **Count repeats as weaker evidence.** The student has just read the solution. Rejected.

## Consequences
- A weak topic whose exercises are all attempted stays weak until new exercises are published or an exam covers it. The page says that repeating does not change the mastery.
- "Study next" can still name a topic whose only unattempted exercises are premium. This cannot happen while no exercise is premium; settle it before billing launches.
- `adaptive.tier_projection` no longer decides anything. It is still filled, exported and erased.
