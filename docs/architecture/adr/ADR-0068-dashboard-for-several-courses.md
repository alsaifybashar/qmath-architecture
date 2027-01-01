# ADR-0068: A dashboard for several courses, with a living island on top

- **Status:** Accepted (2027-01-01). Points marked *(PO)* were decided by the project owner, who also approved the clickable mockup; the others are details of the plan. Supersedes points 1 and 2 of [ADR-0063](ADR-0063-insights-on-the-island.md), and "no blur or glass" in point 5 of [ADR-0060](ADR-0060-student-app-design-v2.md) for one place.
- **Sources:** SRS §2.3, §2.5; README §5.2, §5.6, §5.9; ADR-0055, ADR-0059, ADR-0060, ADR-0061, ADR-0063; `docs/plans/dashboard-island/` (mockup).

## Context
- The dashboard follows one course, the one used last. Students study three or four at the same time, and the others are not there.
- `/island` mixes the game with learning insights. Each makes the other harder to read.
- ADR-0063 took everything but three things off the dashboard, because many blocks at once were overwhelming. That reason still holds.

## Decision
1. **The island is the top half of the dashboard, and it lives** *(PO)*: the 3D scene with slow movement, the level and the XP. The lower half shows the student's courses and progress.
2. **One card for each active course** *(PO)*. Active means started and not finished. The course used last stands first. There are at most four cards, then a link to all courses. A card shows the lessons done, the next lesson, the strong topics and "Continue", and opens the path of the course. Nothing new is stored.
3. **The insights move from `/island` to the dashboard** *(PO)*. At first the page shows four key numbers and one finding. The rest is behind one closed "Show more". Points 3 to 8 of ADR-0063 stay as they are: what is claimed, from how many answers, and what is never shown. `/island/progress` stays as the detailed history, and exam readiness stays on `/exams`.
4. **`/island` is only the game** *(PO)*: the island, the level, today's goal, the focus timer, what the next level adds, and how far the student has come (XP, achievements, finished islands). What the next level adds is read from the layout of the island, so it is never a promise that the scene does not keep.
5. **Frosted glass only on panels that lie over the island** *(PO)*, with one shared class, `.qm-frost`. Blur stays forbidden everywhere else, and `design:check` still counts it. Text on glass has the full text colour and reaches 4.5:1 over black and over white. The panel is solid when the browser has no `backdrop-filter`, or reports that the student asks for less transparency or more contrast. Some browsers do not report the first.
6. **The island may move for longer than 5 seconds.** It is the only thing that may. It has a pause button that the browser remembers, and stands still under `prefers-reduced-motion`, off screen and in a hidden tab. It draws at most 30 frames a second while nobody turns it.
7. **The dashboard does not depend on the scene.** The courses come from static content and the student's progress. `three` loads after them. Until then, and without WebGL, a still picture stands there. On the dashboard the scene takes no drag and no wheel, so the page always scrolls. The list of landmarks (ADR-0059 point 7) stands on `/island`, one link away, and not on the dashboard, where the scene is a picture and nothing in it can be chosen.

## Alternatives
- **The student picks the active courses.** Clear control, but a new table with export and erasure. Not chosen; possible later as "hide this course".
- **Tabs for each course.** Exam results and habits cannot be split by course today, and a tab hides the other courses. Rejected.
- **All charts visible at once.** What the owner found overwhelming before. Rejected.
- **Glass on every card.** Glass over a plain page shows nothing, and blur costs frames on phones. Rejected.
- **One island for each course.** Changes the rules of ADR-0059. Rejected.

## Consequences
- The dashboard loads `three` (about 120 to 140 KB compressed). If real phones are too slow, the still picture becomes the default there; the layout does not change.
- A course that was opened once stays on the dashboard until it is finished, at the end of the list.
- Exam results and study habits are for all courses together, and say so.
