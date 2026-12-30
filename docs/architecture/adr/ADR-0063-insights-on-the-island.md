# ADR-0063: Learning insights on the island page, a dashboard of three things

- **Status:** Accepted (2026-12-30). Points marked *(PO)* were decided by the project owner, most of them on a clickable mockup; the others are details of the plan. Supersedes points 1, 3, 4 and 5 of the proposed [ADR-0061](ADR-0061-dashboard-one-next-step.md); its point 2 (one filled button) stays.
- **Sources:** SRS §2.3, §5; README §5.3, §5.6, §11; ADR-0055, ADR-0058, ADR-0059, ADR-0060; `docs/plans/insights/` (mockup, simulation report and engine prototype).

## Context
- `/island` shows how much a student studies (XP, minutes, streak), but not what goes right or wrong. Every exercise answer is stored with its result, time and hints, and no page uses that history.
- The dashboard shows many blocks at once, which the owner finds overwhelming.
- An insight that is wrong is worse than none. We tested the planned rules on simulated students: comparing the last 20 answers with the 20 before found about 1 % of the students who really improved, and arrows for "rising" or "falling" per topic were wrong at least once for 96 % of steady students.

## Decision
1. **The dashboard shows three things** *(PO)*: the path of lessons, the streak and the island (picture, level, link). Everything else leaves it.
2. **Insights live on `/island`** *(PO)*. At first the page shows the island, the next step, today's goal, the focus timer and one finding. The other findings, charts, topics, exam results and study habits are behind one closed "Show more". `/island/progress` stays as the detailed history. Exam readiness moves to `/exams`.
3. **The menu stands at the left edge of the screen on every page** *(PO)*. The content is centred in the room beside it, up to one shared width of 112rem.
4. **Patterns and facts are different things.** A pattern is a tested claim and shows only when the test passes; a fact is a plain count, shown from 10 first tries.
   - Patterns: improving (later against earlier answers inside the same topic and level), fewer right answers after a break of 14 days or more, fewer right answers when answering in under half the usual time, and many right answers with a hint.
   - Test: one-sided z of at least 2.33 with errors clustered by study day, at least 10 answers on each side and a gap of at least 10 percentage points; for hints, the lower Wilson bound above one third of the last 50 right first tries.
   - At most three findings, in a fixed order. The words are "goes together with", never a cause.
5. **What we do not show:** a message that a student got worse, an arrow per topic, an effect of spacing practice, a comparison with other students, or a grade forecast.
6. **A strong topic (mastery 0.7 or more) shows the word "Strong", not a percentage.** The mastery rule reaches 100 % quickly, also right after wrong answers.
7. **Adaptive owns the insights**: `GET /api/adaptive/v1/insights`. It reads the student's answers through an interface that exams exports (as exams reads weak topics from adaptive), computes on request and stores nothing. When exams cannot be read, the response says so and holds the rest. Analytics data is not used.
8. **Three new signals are collected later** *(PO)*: the kind of mistake (one optional tap), sure or unsure (optional), and the time per exam question. Collection starts only after the DPIA, the retention table and the privacy text name them. They get their own tasks.

## Alternatives
- **One finding line on the dashboard.** In the first mockup; the owner found the page too full. Rejected.
- **A table of insights, filled by events.** More personal data, with retention and erasure of its own, and empty at the start. Rejected while a read on request is fast enough.
- **A threshold of z 1.96.** In the simulation 13.6 % of students would see a false pattern over 30 visits, against 6.0 % at 2.33. Rejected.
- **Radar charts, 7-day averages, growth models, sequence mining.** Hard to read, too few answers per day, or made for researchers. Rejected.

## Consequences
- Most students see facts for a long time: only the hint pattern is likely before about 300 answers. With 9 exercises per topic instead of 24, the simulation finds most patterns rarely. The page must be useful without them.
- The detection rates rest on assumed effect sizes. The constants are checked again on real use before anyone relies on them; the report says how.
- An answer that cannot be read counts as wrong in mastery today (0 points, ADR-0047), but is left out of the insights, so the two can differ.
- FR-ADP-03 (progress, strengths, habits, "study next") is met by `/island` together with the dashboard, no longer by the dashboard alone.
- The basis for the learner profile still waits for the DPO (DPIA P3). Insights are a new view of the same profile and are added to that review before students get them.
