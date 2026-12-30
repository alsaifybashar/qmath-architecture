# ADR-0065: Three signals from the student, off until the data-protection officer approves

- **Status:** Proposed (2026-12-30). The project owner decided only which three signals there are *(PO)*; everything else is a detail of the plan. The switch, and every task that builds on it (from LRN-84 on), waits until this ADR is Accepted; the texts of point 5 do not. The open questions at the end are for the owner and the DPO. Carries out point 8 of [ADR-0063](ADR-0063-insights-on-the-island.md) and gives the facts from the signals their own limits instead of the 10 first tries of its point 4.
- **Sources:** README §4.5, §5.3, §5.6, §11; `contracts/api.md` §4.3, §4.6; `contracts/events.md` §4; `security/dpia.md` (P2, P3); ADR-0055, ADR-0058, ADR-0063, ADR-0064.

## Context
- An answer says whether it was right, not why it was wrong. A slip and a method the student never learned need different next steps.
- Many students are minors, the DPIA is a draft and no DPO is named. New data about a student must not be collected in production before the DPO approves.
- `admin.flags` reaches the browser through `client.json`, for `module.*` flags only. `config.deployed` carries only the modules in maintenance. So a flag today can hide a button, but no server route can see it.

## Decision
1. **Three signals.** Which three is decided *(PO)*; how they are asked, named and measured is not:
   - `mistakeKind`: after a wrong answer to an exercise, one tap: `slip`, `method` (did not know the method) or `misread` (misread the question). It can be changed and taken back.
   - `confidence`: `sure` or `unsure`, sent with the answer to an exercise. It never blocks "Check answer", and nothing is chosen beforehand.
   - `seenSec`: the seconds an exam question was on the screen while the page was visible, sent with autosave.
2. **Stored with the answer, in exams.** Nullable columns on `exams.exercise_attempts` and `exams.attempt_items`; null means not given. They live and are erased with their row, and they are in the student's export. No free text.
3. **Nowhere else.** No event, log, error report or analytics row has a signal, and no admin page shows one. The idempotency key of an answer is checked without `confidence`: neither the stored hash nor the stored response ever holds a signal. Adaptive reads them through the interface that exams exports and stores no copy. No grade, mastery value, XP or exam result depends on them.
4. **One switch, off by default:** the flag `exams.answer-signals` in `admin.flags`, added as `false` by a migration in every environment.
   - Admin adds the switched-on features to `client.json` (`features`) and to `config.deployed` (`features`, additive). Exams keeps its own copy, as with maintenance.
   - Missing, unknown or unreadable means off, on the server too. This is the opposite of the module flags, which fail open.
   - While it is off, the pages do not ask or count, exams stores nothing even when a request has a signal, the route for `mistakeKind` answers `404`, and the reader returns no signal, so findings and next steps are as before.
   - In production it stays off until the DPO has approved the DPIA with the three signals. That is a row in `launch-checklist.md`. The development loop never switches it on in production.
5. **Texts first.** The DPIA, `retention.md` and the privacy page name the signals before the first column is added.
6. **What the student gets back:** three plain counts, never a cause or a reproach. Each has its own limit, because 10 first tries (ADR-0063 point 4) say nothing about how many of them have a signal:
   - the topic where the student was most often sure but wrong: from 10 first tries with a `confidence`, 3 of them sure and wrong in that topic;
   - the most common kind of mistake: from 10 wrong answers with a kind, and more than the next kind;
   - the exam questions that took most time, at most 3, of the newest finished exam: when at least half of its questions were measured.

   They come in an optional field of their own, outside `findings`, and stand with the numbers on `/island`. So they never take the place of a finding, and the limit of three findings stays.
7. **Next steps use the present ranking.** `rankRecommendations` and `selectPracticeItems` get more input; there is no second ranking.
   - `method` in two of the last three wrong answers with a kind, in a weak topic: the lesson first, with the present reason `LESSON_FIRST`. No new reason code, because `recommendation.updated` carries the code.
   - `slip`: the answer does not count towards the two misses in a row that make practice easier, so the next exercise is a similar one.
   - Right but `unsure`: the review comes earlier. This is a task of its own, after the other two.
   - Without signals, or when exams cannot be read, the result is the same as today.

## Alternatives
- **The flag only in the browser.** Smaller, but a request by hand or an old page would still store data in production. Rejected.
- **An environment variable.** One line, but it leaves no audit row, and changing it needs a new deployment. Rejected.
- **The whole exams module in maintenance until the approval.** It would close exercises and exams. Rejected.
- **The signals in `exercise.attempted`.** Adaptive would need no read, but analytics, planner and gamification get the same event. Rejected.
- **The three facts as findings.** They would push out patterns that passed a test, or never be seen behind them. Rejected.
- **A text field "what went wrong?".** Free text of minors. Rejected.

## Consequences
- A tap comes after the answer, and no event tells adaptive. The stored recommendations use it from the next answer or the nightly run; practice sets and reviews use it at once.
- A question that a student looked at and never answered has no autosave, so its time is unknown.
- Old attempts have no signals. The findings stay silent until there are enough.
- `LESSON_FIRST` in an event can now also come from a signal. The event does not say which, and the DPIA names it.

## Open questions
For the owner:
1. Who is the DPO? Nobody can approve until one is named in DPIA §10.
2. The time per exam question is measured without a tap, unlike the other two. Is a line in the privacy text enough, or does the student get a setting to turn it off? The plan has no setting. Storing and counting this time (LRN-86 and LRN-88) waits for the answer.

For the DPO:

3. The legal basis of the three signals (contract, as proposed for P2 and P3, or consent), and whether it differs for students under 18.
4. Whether the signals may be kept as long as the account, like the answers, or for a shorter time.
5. Whether students who already have an account must be told before the switch is turned on.
