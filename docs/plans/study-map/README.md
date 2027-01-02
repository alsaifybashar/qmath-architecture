# Study map: design reference

The decision is [ADR-0070](../../architecture/adr/ADR-0070-study-map.md) (Accepted). The owner approved this design on 2027-01-01. It is a reference, not product code: the page is `apps/web/features/study-map`.

- `prototype.html`: the clickable mockup. Open it in a browser. All numbers in it are invented. The bar at the top switches the number of students, theme, language and width.
- `campus-liu.js`: the scene of Campus Valla: buildings, ground, paths, trees and 60 invented walks. Map data © OpenStreetMap contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- `campus-liu.overpassql` and `build-campus.py`: how that file is made. The app has the same data in `apps/web/public/content/campus/liu.json`.

Heights come from the number of floors where OpenStreetMap has it, and are estimates elsewhere; the university's buildings are drawn 35 % taller. The scene uses deck.gl 10.0.0 (MIT), loaded from a CDN in the mockup only.
