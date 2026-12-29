# ADR-0061: The dashboard shows one next step

- **Status:** Proposed (2026-12-29). Points 1 to 4 change what students see; they need the project owner's acceptance *(PO)* before the tasks that build them start.
- **Sources:** README §5.2, §5.7; ADR-0055, ADR-0058, ADR-0060.

## Context
- The student dashboard shows about ten blocks at once: streak, learning path, "Study next", review today, island, exam readiness, progress chart, habits, exam results, strengths and weaknesses, and a link to mistakes. A student who comes to study must first scan the page and choose.
- Working memory is small and every extra choice slows a decision (Hick's law). Details that are not needed now are better shown on request (progressive disclosure). One clear primary action stands out from the rest (Von Restorff effect).
- The owner wants a calm page that makes studying easy, in the same look as ADR-0060.

## Decision
1. **One next step leads the page** *(PO)*. The first block is "Study next": the course and lesson, one line saying why, and one large filled button. "Later" is a quiet text link. The learning path stays directly below as the place the student recognises.
2. **One filled button per screen** *(PO)*. Every other action on the dashboard is an outline button or a link. A test checks it.
3. **Insights sit behind one fold** *(PO)*. The progress chart, habits, exam results, strengths, weaknesses and the link to mistakes are in one native `<details>` called "Your progress". It is closed on a first visit. The summary line shows the streak and the active days. Whether it was left open is kept in the browser only.
4. **Only blocks with something to say are shown.** "Review today" appears when something is due, exam readiness when an exam is set. An empty or loading block takes no space.
5. **The sidebar has two groups** *(PO)*. Dashboard, Courses and Exams first; Island, Planner and Notifications after a thin divider; Account last. No entry is removed; the phone keeps its four tabs and "More".
6. **Nothing else changes.** No hearts or leagues (ADR-0060). The API, the events and the data stay as they are. The dashboard still renders with every backend down.

## Alternatives
- **A separate "Progress" page.** Cleaner, but adds a menu entry, a route and one more choice. Rejected for now.
- **Keep all blocks, change only the order.** Smallest change, but the number of choices stays the same. Rejected.

## Consequences
- Fewer things compete for attention, so the first action is easier to take. Insights take one press more to reach.
- We cannot tell today whether students miss the insights. The dashboard sends two pseudonymous analytics events (the fold opened, the first action taken) so we can see it afterwards; they carry no personal data.
