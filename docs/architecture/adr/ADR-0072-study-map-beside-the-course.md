# ADR-0072: The study map stands beside the course, grows on demand, and the choice moves to the settings

- **Status:** Accepted (2027-01-02, asked for by the project owner). Supersedes the place of the card in [ADR-0070](ADR-0070-study-map.md) point 12 and the place of the notice in its point 10. Points marked *(PO)* were decided by the project owner.
- **Sources:** README §5.9; ADR-0070.

## Context
The owner saw the map on dev. It took the whole width above the lessons, with white space around it, and the switch with its explanation took more room than the map's own numbers.

## Decision
1. **The map stands at the right of the course** *(PO)*, beside its title and lessons, from 64rem wide. On a narrower screen there is no room beside the course: there it stands above the lessons, smaller than before.
2. **Everything stands inside the map** *(PO)*: the number over it at the top left, and the buttons and the OpenStreetMap credit in its corners.
3. **It grows** *(PO)* when the mouse rests on it for 3 seconds or on a click or tap, and **shrinks** *(PO)* 2 seconds after the mouse left or on a click outside. A button does both for the keyboard, and Escape or moving on with Tab shrinks it. Beside the course it grows over the lessons, which do not move.
4. **The large map has the rest:** the number for each university, and that the walks are made up. The small one has room for the total only.
5. **The switch stands on the account page** *(PO)*, with its explanation. `GET /v1/presence/sharing` reads the choice.
6. **The choice stays off until the student turns it on** (ADR-0070 point 3). The place of a student needs their consent, and a choice that is on beforehand is not consent.

## Consequences
- A student who never opens the account page does not learn that they can be counted, so the map will have fewer dots.
- The small map has moving dots without the notice that their walks are made up; it is one click away.
