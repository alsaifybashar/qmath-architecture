# ADR-0060: PostHog EU Cloud for consented usage analytics and session recordings

- **Status:** Proposed (2026-12-28). The project owner approves the wording first *(PO)*; nothing is merged before the answer. No code that talks to PostHog is part of this decision (USG-02, USG-03 and USG-04 build it).
- **Sources:** README §5.5, §11.3, §11.5, §11.6; DPIA §3, §4, §5, §7, §8; ADR-0013; SRS PRV-01..04, FR-ANL-02, FR-ANL-03. PostHog documents, read on 2026-12-28: [events retention](https://posthog.com/docs/data/events-retention), [recording retention](https://posthog.com/docs/session-replay/data-retention), [data storage and deletion](https://posthog.com/docs/privacy/data-storage), [GDPR compliance](https://posthog.com/docs/privacy/gdpr-compliance), [terms](https://posthog.com/terms).

## Context
- README §5.5 already names PostHog EU Cloud for UX funnels, but no document sets its retention, deletion or consent, and the DPIA says "not used at launch".
- Today's consent has two choices: usage analytics ("pages and features") and device information. It does not cover a recording of what a student does on a page.
- Microsoft Clarity was considered and rejected: it names no EU storage, deletes only a whole project, not one person, and is not meant for sites aimed at people under 18. Students are 13 to 17 as well as adults.

## Decision
1. **PostHog EU Cloud (Frankfurt) is approved for consented usage analytics and session recordings.** It replaces nothing: the pseudonymous pipeline in the analytics module (ADR-0013) stays. Clarity and every other tracker stay out. PostHog is a processor; the DPA is the self-serve form on posthog.com, signed by the controller before the project holds data. PostHog states that Cloud EU is hosted in Frankfurt and that it "may be considered a data processor" (GDPR compliance page).
2. **Retention.** The documents promise **30 days for events and 30 days for recordings**.
   - Recordings: the Free plan keeps them up to 30 days (recording retention page), so the setting is 30 days.
   - Events: PostHog's source says the Free plan keeps them 1 year, and organization admins can set a shorter window; expired events are removed at the next monthly clean-up, not at once. The 30 days of D-09 and of our own raw events are therefore set as the custom window, and the documents say "30 days, removed at a monthly clean-up". If the dashboard does not allow 30 days, the documents must say the real value before launch (retention.md) and the DPO decides.
3. **Heatmaps** are kept 90 days and "can't be deleted per person" (data storage page). They therefore carry no student ID, no pseudonym and no text, only positions on the page. They are listed as a 90-day exception to the 30 days.
4. **Deletion per student.** When a student is erased (`user.deleted`), the consumer that USG-04 builds calls `DELETE /api/projects/<id>/persons/<person_uuid>?delete_events=true&delete_recordings=true`. PostHog states: events are deleted asynchronously in off-peak runs; recordings are destroyed by crypto-shredding. Deleted data stays in PostHog's backups until they expire; a request to delete is not instant. The person ID is the pseudonym of the analytics module, never `qmathUserId`, an email or a name. Events without a person profile cannot be deleted per person, so every captured event carries the pseudonym.
5. **Students aged 13 to 17.** The PostHog terms (posthog.com/terms) contain no rule about the age of the customer's end users. They put the duty on the customer: the customer must have "all necessary rights, licenses, and consents, including from its end users where applicable" and must comply with data protection and child protection law (sections 1 and 13). We write exactly that, and **the question stays open for the DPO**: whether recordings of 13 to 17 year olds rest on their own consent (Swedish age of digital consent: 13) or need more, and whether the recording choice should be off for under-16s. Until the DPO answers, recordings stay off by default and are asked as a separate choice.
6. **Recording needs its own consent.** The banner and the account page get a third choice, "Recordings", off by default, next to usage analytics and device information. It is not part of "Accept all" without being shown. The consent policy version is raised, so every student is asked again (USG-02 builds this). Withdrawing stops recording at once on the device.
7. **What is never recorded.** Typed text is always masked (all inputs and text areas hidden). Account, sign-in, notes and a running exam are never recorded; those pages switch the recording off. Heatmaps and recordings never include lesson notes or answers.
8. **How the library loads.** `posthog-js` is bundled from npm with the app, loaded only after the consent, and sends to the EU host only. No script from a PostHog address is loaded before consent. A billing limit is set in PostHog so a bug cannot run up cost.

## Alternatives
- **Microsoft Clarity.** Rejected, see Context.
- **Only our own events.** Gives no view of what a student does on a page; kept as the base, not as the only tool.
- **No recordings, events only.** Possible if the DPO answers point 5 with no; the decision then holds without points 6 and 7.

## Consequences
- The DPIA, README, retention table, privacy policy, cookie page and consent texts name PostHog EU and recordings, in Swedish and English.
- A new subprocessor: DPA signed and the list in the policy updated before launch.
- Erasure now includes a call to PostHog; if it fails, the consumer retries and the tracker stays open (USG-04).
- Heatmaps are the only data in PostHog that outlives an erasure, for up to 90 days, without any link to the student.
