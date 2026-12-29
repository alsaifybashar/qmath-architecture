# Admin console design profile

Light by default, dark when the device asks for it. Same hues as the student app, flatter and denser. The decision is [ADR-0062](../../../docs/architecture/adr/ADR-0062-admin-console-design.md). `tokens.css` holds the values; `contrast.test.ts` checks every theme block.

## Rules

- **Colour carries meaning, never alone.** Violet (`--qa-primary`) for the main action and the current menu item. Green (`--qa-good`) for live, done and a good change. Red (`--qa-bad`) for failed and a bad change. Amber (`--qa-warn`) for slow or needs a look. Add an icon and a word every time: `StatusBadge`, `Delta`.
- **A change says which way is good.** `Delta` takes `better: 'up' | 'down'`. More students is `up`; more errors is `down`, so a rise in errors is red. A move under 0.5 % is "no change", in grey.
- **One main action per page**, as the one violet button. The rest are plain buttons.
- **Cards** are solid (`--qa-surface`) with a hairline edge; no glass, no blur. Tables use `--qa-hairline` rows.
- **Type.** Nunito (variable), self-hosted. Figures use tabular numerals.
- **Contrast.** Text 4.5:1, control edges and bar segments 3:1, in both themes. Add a colour to `contrast.test.ts` before using it.
- **Narrow screens.** The sidebar becomes one row of links; a page must not scroll sideways except inside a wide table.

## Pieces

`components/ui/ui.tsx`: `StatusBadge`, `Delta`, `StatTile`, `PageHeader`; styles in `components/ui/ui.css`. `delta.ts` holds the logic of a change and its tests.

## Files

- `tokens.css`: the tokens, one block per theme.
- `contrast.test.ts`: the contrast check.
- `fonts/nunito-latin.woff2`: Nunito, Latin subset (covers Swedish). SIL Open Font License, `fonts/OFL.txt`. A copy of the student app's file.
