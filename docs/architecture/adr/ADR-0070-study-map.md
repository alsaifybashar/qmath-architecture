# ADR-0070: The course page shows how many others are studying now, and at which university

- **Status:** Proposed (2027-01-01). Accepted when the owner approves the mockup. Points marked *(PO)* were decided by the project owner; the others are details of the approved plan.
- **Sources:** README §5.5, §5.9, §11; [ADR-0059](ADR-0059-weekly-study-islands.md), [ADR-0063](ADR-0063-insights-on-the-island.md), [ADR-0068](ADR-0068-dashboard-for-several-courses.md), [ADR-0069](ADR-0069-dashboard-starts-with-studying.md); `docs/plans/study-map/prototype.html`.

## Context
- Studying alone is hard. The owner wants a student to see how many others are studying the same course right now and roughly where they are, without anyone being identifiable.
- ADR-0069 left out the number of other students: there was no such number, and a low one says the opposite of what we want.
- An IP address shows whose network it belongs to. RIPE lists 130.236.0.0/16 as Linköping University and 130.237.0.0/18 as KTH. It does not show the building, and the records do not separate the campuses of one university. At home, on mobile data and on a VPN it says nothing useful.

## Decision
1. **The course page shows how many others are studying the course now, and a map with the universities they are at** *(PO)*. This replaces the first point under "Not done" in ADR-0069 for the course page. The dashboard still shows no such number. It is not a comparison of results, so ADR-0063 point 5 stays.
2. **The place is the university, found from the IP address** *(PO)*. The server compares the address with a list of ranges in the code, each checked in RIPE. The address is never stored or logged. Students on another network count in the total only.
3. **The place is used only after the student turns it on.** The switch is off by default. Turning it off removes the stored university at once. Everyone sees the map.
4. **Nobody can be picked out.** The server hides a total and a university below 10 students, and rounds the others down to the nearest 5. A dot stands for a counted student, never for a position. The response has no ID, name or time.
5. **"Now" is the last 10 minutes.** The course, lesson and practice pages report when they open and every 5 minutes while the tab is visible. ADR-0059 rejected a heartbeat for the focus timer; that stays.
6. **No history.** Gamification keeps one row per student, overwritten by each report, and an hourly job deletes rows older than one hour.
7. **Gamification stores the choice** (when it was given and withdrawn, and the policy version), not the consent ledger of the profile module. The choice concerns one function in one module, and the consent banner and `user.consent.changed` do not change. The DPO confirms this.
8. **Off in production until the DPO has signed the DPIA with this function.** `GAMIFICATION_STUDY_MAP` turns it on for each environment.
9. **The map is drawn with deck.gl 10** *(PO)*, for its look and animation: a tilted map of Sweden on which a column rises for each counted student, with a slow camera and a pulse. Only `@deck.gl/core` and `@deck.gl/layers`, pinned and bundled by us, with WebGL 2. The outline is self-hosted (Natural Earth, public domain); there are no map tiles.
10. **The scene is decoration.** The numbers stand beside it as text, also without WebGL. It loads on demand, only on the course page and only when a university is shown. It has a pause button and stands still under `prefers-reduced-motion`. It joins the island scene as an exception to the 5-second motion rule of the design profile. The height and place of a column say nothing about a student.

## Alternatives
- **One dot per student at the real place.** In a small group a dot and the moment it appears reveal who it is. Rejected.
- **An inline SVG map.** The first mockup, with no dependency. The owner chose the animation and design of deck.gl instead.
- **The same scene in `three`**, which the islands already use. No new dependency and a smaller download, but we would build the map projection, columns and camera ourselves. Not chosen.
- **The student picks a region, or the browser asks for the position.** Offered to the owner, who chose the IP address.
- **The city from Vercel's location headers.** No accuracy is stated for them. Rejected.

## Consequences
- deck.gl is a second 3D library. The parts we use are 605 KB compressed (measured 2027-01-01 with esbuild), against 120–140 KB for `three`. Speed and battery on real phones are checked before the release.
- deck.gl 10.0.0 came out on 2026-12-25. It ran in Chromium under a policy like ours, without `unsafe-eval`.
- Until 10 students share a course and a university within 10 minutes, the card shows a neutral line and no map.
- Someone with several fake accounts can lift a small group over the limit. Rounding makes this harder, not impossible. The DPIA names this risk.
- The ranges can change. Each one is checked again in RIPE when the list is edited, and with a visit from the network itself where we can.
- Presence and the choice are personal data: exported, erased with the account, and named in the DPIA, the retention table and the privacy text before the function is on for students.
