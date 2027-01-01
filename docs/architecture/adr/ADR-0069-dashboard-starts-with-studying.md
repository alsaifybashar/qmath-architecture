# ADR-0069: The dashboard starts with studying

- **Status:** Accepted (2027-01-01). Points marked *(PO)* come from the project owner's review of the new dashboard on the dev site; the others are details of the plan. Changes the size of the island in point 1 of [ADR-0068](ADR-0068-dashboard-for-several-courses.md); the rest of ADR-0068 stays.
- **Sources:** README §5.2, §5.6; ADR-0059, ADR-0061, ADR-0063, ADR-0068.

## Context
- On a laptop the island takes more than half of the first screen, and "Continue" stands at its lower edge.
- With one course its name, the chapter and the lesson are written two or three times, and the whole chapter is listed.
- "2 days left", "topics strong" and a dash do not say what they mean. The streak and the study days look like the same number.
- The phone menu stays up to 1152 px, so it also stands on small laptops.

## Decision
1. **Studying comes first** *(PO)*. The island takes about 40 % of the height instead of half. "Continue" stands well inside the first screen.
2. **Each thing is said once** *(PO)*. In a card the path shows the current lesson and the next three, then a link to all lessons. Done, current and coming lessons look different. "Chapter 1 of 1" is not shown.
3. **A number says what it means, or is not shown** *(PO)*. A number without data is left out, and the finding below says what is needed to see it. Words replace jargon: "You master 2 of 8 topics".
4. **The streak is friendly** *(PO)*. It has an icon, says whether today is done, and says that it survives one missed day (ADR-0059 point 6). It never threatens with a loss.
5. **Today's goal stands on the dashboard** *(PO)*. The student already chooses it; `/island` stays the place to change it.
6. **The sidebar starts at 60rem** *(PO)* instead of 72rem.

## Not done
- **"412 students studied this chapter".** There is no such number today, with few students it would say the opposite, and ADR-0063 point 5 shows no comparison with others.
- **A time for each lesson.** No lesson has one, and a guess would be wrong. It needs a field that the authors fill in.

## Consequences
- The island is smaller on the dashboard. `/island` shows it in full.
- Key numbers can be fewer than four, so a new student sees only what is true for them. They are settled before they are shown, so the row does not change while it is read.
