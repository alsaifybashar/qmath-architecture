# ADR-0051: Launch without an external penetration test

- **Status:** Accepted (2026-12-21). Decided by the project owner *(PO)* as D-13 on 2026-12-21. Supersedes only the pre-launch penetration-test gate: the "Assurance" bullet "One external penetration test before launch" in [ADR-0037](ADR-0037-incident-response-dpia.md) §Decision, its Consequence that the launch checklist includes the penetration test, and the ORR item "penetration test done" in [ADR-0040](ADR-0040-operations-readiness.md) §Decision. The rest of both ADRs is unchanged.
- **Sources:** ADR-0037, ADR-0040; README §11.7, §14.4; `traceability.md` "Open launch gates" G-2; [`prelaunch-review.md`](../prelaunch-review.md) C-12 and D-13; [`security/stride.md`](../security/stride.md); [`security/dpia.md`](../security/dpia.md).

## Context
- ADR-0037 (Assurance) requires "one external penetration test before launch and after major changes, covering the identity flows and the admin plane", and its Consequences put the test on the launch checklist. ADR-0040 lists "DPIA signed and penetration test done (ADR-0037)" as an ORR launch-gate item. README §11.7 and traceability G-2 repeat the gate.
- The pre-launch review rates the missing test **H** (C-12) and asks the PO to fund it (D-13).
- The first launch is the free launch: the tutor and billing modules are off, so no Bedrock or Stripe call happens and no payment data exists. Qmath has one maintainer, and the PO chose not to fund an external test for this launch.
- The surfaces a test would cover are reviewed in the STRIDE pass (`security/stride.md`): identity and the `qm:uid` hook, the admin plane, internal routes, the grader, Storage, the event bus.

## Decision
1. **No external penetration test before the free launch** *(PO, D-13)*. The pre-launch test in ADR-0037 and the ORR item in ADR-0040 no longer block launch. The risk is accepted.
2. **Compensating controls**, each a launch gate in [`launch-checklist.md`](../../operations/launch-checklist.md):
   - the internal STRIDE pass, `security/stride.md`, with every new **M** or **H** finding fixed or accepted by the PO before launch. It is done per trust boundary, with a map from each module to the rows that cover it (§1a); that counts as the "STRIDE pass per module" of ADR-0037 and README §11.7;
   - the pre-launch security review (`prelaunch-review.md`) with each **H** row closed or accepted in writing;
   - Vercel Firewall rules: rate limits on sign-in, sign-up, password reset, MFA, the analytics beacon and exports (D-04), and the IP allowlist on `qmath-admin` (D-03), both recorded in `docs/operations/platform-setup.md`;
   - the CI gates that already run on every PR (gitleaks, OSV-Scanner, Semgrep, the RLS and isolation tests).
3. **Revisit trigger.** An external penetration test of the identity flows (including the access-token hook) and the admin plane is done and its High findings fixed **before billing or the tutor launches, or when 1,000 students are registered, whichever comes first**. Until then the DPIA records this accepted risk (`security/dpia.md` §7).
4. **Unchanged:** the penetration test "after major changes" in ADR-0037, the yearly penetration test in README §14.4, and the STRIDE pass per module (met by the per-boundary pass with its module map, point 2).

## Alternatives
- **Fund one test now (the review's recommendation).** Closes C-12. The PO did not fund it for a launch with no payments and no AI. Rejected for the free launch; it comes back at the trigger.
- **Delay launch until a test is funded.** No students, no feedback, and the same budget gap later. Rejected.
- **Use an automated scanner as the test.** Finds header and TLS issues, not the access-control and identity flaws the test is for. Not counted as a substitute; it may still run.

## Consequences
- **Accepted risk:** an exploitable flaw that only an external tester would find may reach production. The STRIDE pass found four new **M** issues and no **H** (`security/stride.md` §9); a tester might find more.
- `traceability.md` gate G-2 and README §11.7 still describe the pre-launch test. They are updated to point here after this ADR merges (launch checklist row 3.12).
- `prelaunch-review.md` C-12 moves to "accepted (D-13, ADR-0051)" once the STRIDE pass and the DPIA exist; the DPIA still needs DPO sign-off.
- The trigger needs someone to watch the registered-student count. The launch checklist names it.
