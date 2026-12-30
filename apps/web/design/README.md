# Student app design profile (v2)

A path of lessons, chunky buttons, a calm palette in two themes. Decided in [ADR-0060](../../../docs/architecture/adr/ADR-0060-student-app-design-v2.md). `tokens.css` holds the values and the shared classes; feature styles live in `features/<feature>/<feature>.css` and use only the tokens.

## Themes

- Light and dark are one design: same layout, shapes and hues, only the lightness of the tokens differs. A student picks `light`, `dark` or `system` (profile field `theme`). The choice is the cookie `qm-theme`, read in `app/layout.tsx` and set as `data-theme` on `<html>`, so there is no flash.
- The default is `DEFAULT_THEME` in `theme.ts`: `dark` until every page uses tokens only, then `light`.
- A colour exists only as a token inside a `/* theme: … */` block of `tokens.css`. `contrast.test.ts` reads those blocks, so a new colour for text or a control edge is added there first, in both themes.

## Rules

- **Colour carries one meaning each.** Violet (`--qm-primary`) for the main action, the current lesson and links. Green (`--qm-good`) for correct, done and strong. Red (`--qm-bad`) for wrong and overdue. Amber (`--qm-accent`) for XP, time, streak and "to work on". Never colour alone: add a word or an icon.
- **Violet blocks** are for the landing page only (`.qm-home-band`): one around the sample question and one that closes the page. Text and focus rings on them use `--qm-primary-text`, the only colour tested on violet.
- **Contrast.** Text 4.5:1, control edges and focus rings 3:1, in both themes (tested).
- **Spacing** on the 4/8 px scale (`--qm-space-*`). Hero, question and result screens are centred on one axis; cards have the same padding on all sides; siblings have equal gaps.
- **Shapes.** Cards `--qm-radius-lg` (16 px) with a 2 px `--qm-hairline` border, controls `--qm-radius` (12 px). No glass, no blur, no shadows on cards.
- **Chunky buttons.** The face sits on a 4 px edge that flattens when pressed. `.qm-button` and `button[type=submit]` are primary; `.qm-button-secondary` and a plain `<button>` are quiet; a disabled button is flat.
- **Type.** Nunito (variable, 400–900): 800 for headings and buttons, 600–700 for text. Nothing smaller than `--qm-text-sm`, except labels inside charts (13 px). Maths keeps its own rendering.
- **Shared pieces:** `.qm-card`, `.qm-panel`, `.qm-number`, `.qm-notice`, `.qm-button`, `.qm-actions`, and a native `<progress>` for every meter (`--qm-meter: var(--qm-good)` for done, `var(--qm-accent)` for time or XP).
- **Touch targets** are at least 44 px high.
- **Motion** is short, says something (right, done, start here) and stops under `prefers-reduced-motion`. Nothing moves for more than 5 seconds, and a wrong answer never moves.
- **The mascot** is decoration: inline SVG, `aria-hidden`, never the only carrier of a message.
- **Everything is self-hosted**: the CSP refuses any external font, image or stylesheet.

## Checks

`pnpm --filter @qmath/web design:check` scans every stylesheet except `tokens.css` for hex and `rgb()` colours, blur, other fonts, thin weights and spacing off the 4 px grid. It compares with `check-baseline.json` and fails when a file gets worse. Fix a file, then lower its numbers in the baseline; never raise them.

## Old tokens

`--qm-glass`, `--qm-calm`, `--qm-dim` and `--qm-glow-*` are aliases kept for feature styles written for the glass design. Move a style to `--qm-bg`, `--qm-surface`, `--qm-muted` when you touch it; the aliases go when none is left. Fixed colours (`rgb(255 255 255 / …)`, hex) in a feature style break the light theme: use a token.

## Files

- `fonts/overlock-latin-{400,700,900}.woff2`: Overlock, three static weights, Latin subset (covers Swedish). SIL Open Font License, `fonts/OFL.txt`.
- `theme.ts`: the theme values, the cookie name and `parseTheme`.
