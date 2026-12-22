# Student app design profile

Slim, dark and calm, with frosted glass. Approved mockups: dashboard, lesson and home (2026-12-22). `tokens.css` holds the values and shared classes; feature styles live in `features/<feature>/<feature>.css` and use only the tokens.

## Rules

- **Dark only.** The profile's `theme` field stays in the API; the account page has no control for it until a light version exists.
- **Colour carries meaning.** White (`--qm-primary`) for the main action. Amber (`--qm-accent`) for charts, highlights and "to work on". Green (`--qm-good`) for correct, done and strong. Red (`--qm-bad`) for wrong and overdue. Never colour alone: add a word or an icon.
- **Glass** (`.qm-card`) for navigation and short content. Long text, maths and forms sit on `.qm-panel`, which is nearly solid. Never put glass inside glass: use `--qm-hairline` borders there, because every blur layer costs frames on phones.
- **Type.** Outfit, weight 300 for page titles and large numbers, 400 for text, 500 for buttons. Nothing smaller than `--qm-text-sm`, except labels inside charts (13 px).
- **Large numbers** may dim their less important digits with `--qm-dim`, only at 24 px and up. Keep the number one text node for screen readers and tests, or give it one accessible label.
- **Shared pieces:** `.qm-card`, `.qm-panel`, `.qm-number`, `.qm-notice`, `.qm-button`, `.qm-actions`, and a native `<progress>` for every meter (`--qm-meter: var(--qm-good)` where it means done).
- **Touch targets** are at least 44 px high.
- **Contrast.** `contrast.test.ts` checks the tokens against the lightest glass. Add a colour there before using it for text or a control edge.
- **Fallbacks.** Reduced transparency, or a browser without `backdrop-filter`, gets solid panels. Reduced motion stops animation.
- **Everything is self-hosted**: the CSP refuses any external font, image or stylesheet.

## Files

- `fonts/outfit-latin.woff2`: Outfit, variable weight, Latin subset (covers Swedish). SIL Open Font License, `fonts/OFL.txt`.
- `contours.svg`: level curves of a sum of Gaussians and a small sine wave, drawn for Qmath.
