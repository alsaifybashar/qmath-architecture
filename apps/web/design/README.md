# Student app design profile (v2)

A path of lessons, chunky buttons, a calm palette in two themes. Decided in [ADR-0060](../../../docs/architecture/adr/ADR-0060-student-app-design-v2.md). `tokens.css` holds the values and the shared classes; feature styles live in `features/<feature>/<feature>.css` and use only the tokens.

## Themes

- Light and dark are one design: same layout, shapes and hues, only the lightness of the tokens differs. A student picks `light`, `dark` or `system` (profile field `theme`). The choice is the cookie `qm-theme`, read in `app/layout.tsx` and set as `data-theme` on `<html>`, so there is no flash.
- The default is `DEFAULT_THEME` in `theme.ts`: `light`.
- A colour exists only as a token inside a `/* theme: … */` block of `tokens.css`. `contrast.test.ts` reads those blocks, so a new colour for text or a control edge is added there first, in both themes.

## Rules

- **Colour carries one meaning each.** Violet (`--qm-primary`) for the main action, the current lesson and links. Green (`--qm-good`) for correct, done and strong. Red (`--qm-bad`) for wrong and overdue. Amber (`--qm-accent`) for XP, time, streak and "to work on". Never colour alone: add a word or an icon.
- **Violet blocks** are for the landing page only (`.qm-home-band`): one around the sample question and one that closes the page. Text and focus rings on them use `--qm-primary-text`, the only colour tested on violet.
- **Sign-in pages** (`app/[locale]/(auth)`) are a picture beside a short form (`features/account/auth.css`). The picture (`.qm-night`) has its own colours, the same in both themes, and is used nowhere else. The site's header shows only its logo there.
- **Contrast.** Text 4.5:1, control edges and focus rings 3:1, in both themes (tested).
- **Spacing** on the 4/8 px scale (`--qm-space-*`). Hero, question and result screens are centred on one axis; cards have the same padding on all sides; siblings have equal gaps.
- **Page width.** Signed-in pages (`/dashboard`, `/courses` and the rest of `app/[locale]/(app)`) share one width, `--qm-page` (112rem, menu included), so the edges of the header, the content and the footer are the same on each of them. Public pages are 90rem. Paragraphs and lists of text are at most `70ch` wide.
- **Top of a page.** `PageTop` (`components/shell/page-top.tsx`): the `h1` and, on a page below another one, the link back above it. Lesson and formula pages still write `.qm-back` themselves, in grey. No second link back further down. The `h1` stays a direct child of `#qm-content`.
- **Blocks.** Every block on a page is a `.qm-card`; `.qm-panel` is only for long text and exam questions. A `.qm-notice` that stands between cards is as wide as they are: a `div` with its text in a `p`, because a `p` itself ends at `70ch`. There are 1.5rem (`--qm-space-6`) between blocks.
- **Columns.** `.qm-columns` is two equal columns from 60rem and one below, for the cards of a page or for the two parts of one card. From 60rem no page has an empty right half: a block without a neighbour takes the whole row (`grid-column: 1 / -1`), and one sentence does not fill a half on its own. The order in the code is the reading order. Exam questions and practice stay narrow on purpose, because one question is read at a time.
- **Menu.** From 60rem the menu is a rail of icons at the left edge of the screen, under the logo. It opens over the page on hover and keyboard focus, and the page does not move. The content is centred in the room beside it, and the consent banner stands clear of the open menu. Below 60rem the menu is tabs along the bottom (`components/shell/shell.css`); `--qm-tabs` is the room they take, and 0 beside the rail.
- **Shapes.** Cards `--qm-radius-lg` (16 px) with a 2 px `--qm-hairline` border, controls `--qm-radius` (12 px). No glass, no blur, no shadows on cards, with one exception:
- **Glass.** `.qm-frost` is for a panel that lies over the island scene, and nothing else ([ADR-0068](../../../docs/architecture/adr/ADR-0068-dashboard-for-several-courses.md)). Inside it `--qm-muted`, `--qm-link` and `--qm-focus` are the full text colour, the only one that is readable over every scene (tested). Green, red and amber are not, so never use them for text on glass. It turns solid without `backdrop-filter`, with less transparency and with more contrast.
- **Chunky buttons.** The face sits on a 4 px edge that flattens when pressed. `.qm-button` and `button[type=submit]` are primary; `.qm-button-secondary` and a plain `<button>` are the second choice; a disabled button is flat. `.qm-button-quiet`, alone on a link or a button, has no edge and is 44 px high: for a step beside the main action, such as Back or Cancel. It is `type="button"`, because the violet of a submit button wins, and it belongs in `.qm-actions`, which puts its words in line with the text around it.
- **Type.** Overlock in the weights 400, 700 and 900. A weight of 800 shows as 900, and 600 as 700. Nothing smaller than `--qm-text-sm`, except labels inside charts, the tabs of the menu and the footer (13 px). Maths keeps its own rendering.
- **The page of a section of a book** (`.qm-reading`, [ADR-0071](../../../docs/architecture/adr/ADR-0071-calm-reading-page-and-moving-figures.md)) is the one exception to the rules on the menu, on type and on colour: no header, menu or footer, titles in Newsreader (`--qm-font-newsreader`), and the wash `--qm-wash-*` behind the top. Use none of these elsewhere. Text on the wash is tested at 4.5:1.
- **Shared pieces:** `PageTop`, `.qm-back`, `.qm-card`, `.qm-panel`, `.qm-columns`, `.qm-number`, `.qm-notice`, `.qm-button`, `.qm-button-quiet`, `.qm-actions`, and a native `<progress>` for every meter (`--qm-meter: var(--qm-good)` for done, `var(--qm-accent)` for time or XP). Its edge is `--qm-border`, so that an empty bar is seen.
- **Touch targets** are at least 44 px high. The links in the footer, and the button for the privacy settings below them, are 24 px high, with 24 px between them in a row and 8 px between rows.
- **Motion** is short, says something (right, done, start here) and stops under `prefers-reduced-motion`. Nothing moves for more than 5 seconds, except the island scene (ADR-0068) and the study map (ADR-0070), which have a pause button, and a wrong answer never moves. On the landing page, drawings may also move with the scroll; text and buttons never wait for it.
- **The mascot** is decoration: inline SVG, `aria-hidden`, never the only carrier of a message.
- **Everything is self-hosted**: the CSP refuses any external font, image or stylesheet.

## Checks

`pnpm --filter @qmath/web design:check` scans every stylesheet except `tokens.css` for hex and `rgb()` colours, blur, other fonts, thin weights and spacing off the 4 px grid. It compares with `check-baseline.json` and fails when a file gets worse. Fix a file, then lower its numbers in the baseline; never raise them.

## Old tokens

`--qm-glass`, `--qm-calm`, `--qm-dim` and `--qm-glow-*` are aliases kept for feature styles written for the glass design. Move a style to `--qm-bg`, `--qm-surface`, `--qm-muted` when you touch it; the aliases go when none is left. Fixed colours (`rgb(255 255 255 / …)`, hex) in a feature style break the light theme: use a token.

## Files

- `fonts/overlock-latin-{400,700,900}.woff2`: Overlock, three static weights, Latin subset (covers Swedish). SIL Open Font License, `fonts/OFL.txt`.
- `fonts/newsreader-latin-400.woff2`: Newsreader, one weight with its optical sizes, Latin subset. SIL Open Font License, `fonts/newsreader-OFL.txt`.
- `theme.ts`: the theme values, the cookie name and `parseTheme`.
