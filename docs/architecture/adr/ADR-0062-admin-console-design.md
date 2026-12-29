# ADR-0062: Admin console design: light first, one shell, shared components

- **Status:** Accepted (2026-12-29). The look was approved by the project owner on a clickable mockup (colours matched to the student app on request); the rest are details of the plan.
- **Sources:** [ADR-0060](ADR-0060-student-app-design-v2.md) (student tokens, Nunito), README §5.11 and §10 (the admin plane), `apps/admin/design/README.md`.

## Context
- The admin console is plain HTML with system fonts and a blue accent. Content work is the hardest part: a course of 166 versions goes through submit, approve and publish, and nothing shows which step each item is in or whether students can see it yet.
- Numbers that change (students, errors, latency) have no common way to show better or worse.
- The student app has tokens and rules (ADR-0060); the admin has none, so each admin page decides its own colours.

## Decision
1. **Own admin look, light by default, dark when the device asks for it.** No theme setting. Tokens live in `apps/admin/design/tokens.css`, with `contrast.test.ts` over every theme block, as in the student app.
2. **Same hues as the student app.** Violet-indigo is the main action and the current menu item; green, red and amber keep the meaning they have for students (good, bad, warning). Nunito, self-hosted: the CSP allows no external font. The surfaces are flatter and denser than the student pages: solid cards, no glass, tables and tight spacing.
3. **A change is never colour alone.** `Delta` shows arrow, word and number, and its colour says whether the change is *good*: the caller says which direction is better (`better: 'up' | 'down'`), so more errors is red and faster responses are green. `StatusBadge` carries an icon and a word.
4. **One shell.** A sidebar grouped by task (overview; content; people; money; operations), built from the sections the admin's roles allow (`SECTIONS`, unchanged). On a phone it becomes one row of links. The routes, roles, MFA level and IP rules are not touched.
5. **Shared pieces in `apps/admin/components/ui/`:** `StatusBadge`, `Delta`, `StatTile`, `PageHeader`. Later pages use them; the existing ops views keep their own until they are moved.
6. **Build order.** Foundation (this ADR, tokens, pieces, shell), then the content lane (course pipeline with a status per item type, publish status that says when students see it, editor with a student preview, import result), then the overview with its tiles, then the other sections.
7. **Not changed:** admin routes and contracts, roles, the two-planes rule, the maths rendering.

## Alternatives
- **The student tokens as they are (dark glass or the new light).** One system, but glass and large touch targets cost density in tables, and admins work on desktop. Rejected: the hues are shared, the surfaces are not.
- **A neutral grey SaaS look.** Clear split from the student app, but a second set of hues for status that people must learn. Rejected.
- **A UI library.** A dependency for four small pieces, and its colours would need the same contrast test. Rejected.

## Consequences
- Pages that use `--qa-*` tokens follow the new look at once; the old names `--qa-accent` and `--qa-accent-text` are gone, and `--qa-error` stays as an alias of `--qa-bad`.
- The ops views (health, costs, billing) take their colours from the tokens now, so they change with the theme; their layout is moved in the later PRs.
- The admin has its own copy of the Nunito file (SIL OFL), as an app is a separate Vercel project.
