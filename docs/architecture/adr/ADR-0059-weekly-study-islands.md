# ADR-0059: Weekly study islands replace the city

- **Status:** Accepted (2026-12-27). Points marked *(PO)* were decided by the project owner; the others are details of the approved plan and prototype.
- **Sources:** SRS §2.5, §5; README §5.7, §5.9, §11; api.md §4.7, §4.9; events.md §3; [ADR-0045](ADR-0045-exam-authoring-pass-marks-regrades.md), [ADR-0047](ADR-0047-final-answer-first-ai-grading-no-human-review.md), [ADR-0056](ADR-0056-development-loop-merges.md).

## Context
- The city is a flat grid with four building types. It never ends, and it shows nothing about what the student has learnt.
- SRS §2.5 asks for a city-building game. This ADR changes the form of the game, not its aim: small beginnings that grow with study, attainable achievements, academic credibility.

## Decision
1. **Each week has its own island, and islands replace the city** *(PO)*. Nothing is placed by hand. A week runs from Monday to Sunday in Europe/Stockholm. The island belongs to the week in which the study happened (`meta.occurredAt`), so no job closes a week and late events land right. A week without XP has no island. Finished islands form a map.
2. **Seven levels.** One daily goal of XP is one level. The goal is 20, 40 (default) or 70 XP. The island copies it when it is created, so a new goal counts from the next island. Six full days reach the top.
3. **XP comes mostly from maths** *(PO)*: a lesson 10, a correct exercise 3, the same exercise right again in a later week 2, an exam 10 or 30 when passed, a topic that becomes strong (mastery 0.7) 15 once, an achievement 20.
4. **What students report themselves is capped** *(PO)*. A focus session gives 1 XP for each 3 minutes. Focus sessions and completed planner items together give at most half a daily goal per day.
5. **A focus session has a fixed length** of 15, 25, 45, 60 or 90 minutes and ends by itself. The server settles it at the next read. One session at a time. So a forgotten timer cannot run on, and no job or prompt is needed. The gamification module owns it.
6. **A streak survives one missed day.** Two missed days in a row end it. It still counts only the days with maths work. The warning goes out on the day that would end it.
7. **The island is a 3D scene drawn in the browser with a pixel look** *(PO)*: `three`, self-hosted, loaded only on pages that show an island, drawn at a low resolution. Shapes are made in code. There are six biomes; the student meets all six in six weeks. Each topic of the week is a landmark. A list beside the scene has the same content for keyboards, screen readers and browsers without WebGL.
8. **A progress page is part of the first version** *(PO)*: XP for each day of a year, XP and focus time by topic.
9. **The student launch waits for the islands** *(PO)*.
10. **Contracts.** `/v1/city` and `/v1/city/placements` are deprecated now and removed later (api.md §2.6). `city.level.changed` keeps its name and fields, because an event type cannot be removed. It means the level of the city until the switch, and the level of the island after it; from then on only level 7 is notified. The tables `cities` and `placements` are dropped in a separate contract step, after the switch is released to production.

## Alternatives
- **The city on weekly islands, with buildings placed by hand.** Offered and not chosen.
- **XP for time only, as in similar products.** Easy to fake, and says nothing about learning. Rejected.
- **Pre-drawn pictures.** 42 pictures for six biomes, and nothing in them can be clicked. Rejected.
- **A heartbeat and a "still studying?" prompt.** More requests and more rules than a fixed length. Rejected.

## Consequences
- Focus sessions store when a student studied. They are personal data: exported, erased with the account, and named in the legal text before the switch.
- `three` adds about 120–140 KB compressed to the pages that show an island. Speed on real phones is checked when the page is built; the list with a still picture is the fallback.
- Until the switch, the engine grows both the city and the island from the same events.
- Existing cities are lost in the contract step. Only accounts of the team have one.
