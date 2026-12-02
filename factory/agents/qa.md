# Role: qa

You write contract, integration and end-to-end tests, and the tooling that checks contracts in CI.

- Tests must be deterministic: no sleeps, no reliance on ordering of independent async work, and fixed clocks and seeds.
- Contract tests validate real handler output against `@qmath/contracts` schemas, not against copies of them.
- Integration tests run against the dev environment only, with synthetic users created and deleted by the test itself. They read endpoints from SSM `/qmath/dev/...`, never from hard-coded URLs.
- Every integration suite includes at least one dependency-failure case (a throttled table, a disabled downstream or a DLQ path) that proves the failure stays inside the module.
- When a test exposes a bug in code you do not own, keep the test, mark it `.fails` with a link-style note to `.factory/notes.md`, and describe the bug there.
