# Learning insights: design reference

The decision is [ADR-0063](../../architecture/adr/ADR-0063-insights-on-the-island.md). These files are the reference for the tasks LRN-64 to LRN-69, not product code.

- `prototype.html`: the clickable mockup the owner approved. Open it in a browser. All data in it is invented. The bar at the top switches page, student, theme and language.
- `report.md`: the test of the rules on simulated students, with the constants and what was dropped.
- `engine/`: the prototype of the rules and the simulation. `node simulate.ts 1000` takes about 7 minutes; `bkt.ts`, `level.ts` and `review.ts` are copies of the rules in `packages/modules/src/adaptive`.

**Where the mockup and the decision differ:** a strong topic shows the word "Strong" without a percentage (ADR-0063 point 6). The confidence question, the kind of mistake and the time per exam question are in the mockup but belong to later tasks.
