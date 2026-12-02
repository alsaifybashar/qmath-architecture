# Notes for the orchestrator (from MONO-02)

## Lambda runtime conflict

- The factory brief says Lambdas are Node.js 22 on arm64.
- ADR-0040 (higher number, Accepted 2026-12-02) says standardise on `nodejs24.x` now. Node.js 22 is deprecated on 2027-05-30.
- `.nvmrc` pins Node 22 and `package.json` `engines` is `>=22 <23`.
- CLAUDE.md §2.5 follows ADR-0040 (`nodejs24.x`). It says local Node comes from `.nvmrc` and does not state a version.
- Action needed: decide whether to move `.nvmrc` and `engines` to Node 24 (a task outside MONO-02's paths), and confirm the runtime the factory brief should cite.

## Dependencies referenced but not present

- `@qmath/shared-lambda` (`packages/shared-lambda`): CLAUDE.md §2.5 names it as the Powertools wrapper. It does not exist yet.
- `.github/` (CI, deploy and ops workflows) and CODEOWNERS: CONTRIBUTING.md describes their behaviour from README §14.3. Neither exists yet.
- `runbooks/` (RB-01..RB-15, PB-01..PB-06): CLAUDE.md §5 and CONTRIBUTING.md refer to them. None exist yet.
- `infra/config/`: CLAUDE.md §4 says account IDs live there. The directory does not exist yet.

These are documented as rules now. They should be checked once the tasks that create them land.
