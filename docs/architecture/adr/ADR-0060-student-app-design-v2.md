# ADR-0060: Student app design v2: a maths path, light and dark

- **Status:** Accepted (2026-12-28). Points marked *(PO)* were decided by the project owner after they reviewed a clickable mockup; the others are details of the plan.
- **Sources:** `apps/web/design/README.md` (the earlier rules: dark only, frosted glass), [ADR-0055](ADR-0055-free-practice-sets.md), [ADR-0058](ADR-0058-solution-on-request-after-a-wrong-answer.md), [ADR-0059](ADR-0059-weekly-study-islands.md); README §5.2.

## Context
- The student app was dark only, with frosted glass (merged 2026-12-22). The owner found the pages hard to follow and not familiar to students, and asked for a clean design that works in light and dark, in the style of a gamified language app, for maths.
- No ADR recorded the glass design, so this ADR replaces the rules in `design/README.md` and does not supersede another ADR.

## Decision
1. **One design in two themes** *(PO)*. Light and dark use the same layout, shapes and hues; only the lightness of the tokens changes. The student chooses `light`, `dark` or `system` (the values the profile already stores as `theme`). The choice is a cookie read by the server, so the first paint has the right colours without an inline script. The end state is `light` (light first). Until every page is on the new tokens the default stays `dark`, set in one place (`DEFAULT_THEME`).
2. **The patterns of a gamified language app, for maths** *(PO)*: a learning path of lessons for each course, chunky buttons, a question screen with a progress bar and a feedback bar at the bottom, daily goal and quests, a lesson-complete screen. We copy no asset: not the character, name, illustrations, colours or font. There are no hearts and no leagues: practice is free (ADR-0055) and a heart would punish the student for a wrong answer.
3. **Formla has its own character** *(PO)*, drawn as inline SVG, for the landing page, the path, the feedback bar, lesson complete and empty states. It is decoration (`aria-hidden`) and never carries content.
4. **A student can try one question before an account** *(PO)*. The question is checked in the browser. Nothing is sent or stored, so it needs no backend and works when every module is down. After a right answer the page offers sign-up. The first lesson is the next step after sign-up.
5. **Rules the code keeps.** Spacing on a 4/8 px scale; text 4.5:1 and control edges 3:1 in both themes, checked by `contrast.test.ts` on every theme block; no blur or glass; a result is never shown by colour alone; touch targets 44 px; motion off under `prefers-reduced-motion`.
6. **Type.** Nunito, self-hosted (SIL OFL), replaces Outfit. The CSP allows no external fonts (README §10).
7. **Not changed:** routes, events, data and the maths rendering.

## Alternatives
- **A calm, plain style (as in Brilliant or Coursera).** Built as the first mockup; the owner found it uneven and not professional enough, and chose the gamified style. Rejected.
- **Keep dark glass and only rearrange pages.** Blur costs frames on phones and gives low contrast on light screens. Rejected.
- **Light only.** Many students study in the evening. Rejected.

## Consequences
- The pages move to the new look in phases (shared styles, public pages and sign-up, app shell and path, lesson and exam pages, the rest). Old token names (`--qm-glass`, `--qm-calm`, `--qm-dim`, `--qm-glow-*`) stay as aliases for feature styles until those are moved; the aliases are then removed.
- Feature styles with fixed colours must be moved to tokens before the default becomes `light`.
- The student launch waits for the redesign, as it already waits for the islands (ADR-0059).
- Mockups and reviews: the approved mockup is only a start; pages are adjusted as they are built.
