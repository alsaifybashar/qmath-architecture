<!-- Approved by the maintainer on 2026-12-27. The tutor, teacher accounts and payments are not part of it. -->

# Next features for the development loop, and the agents that build them

## Context

The learning platform is almost finished as planned: 5 old tasks are left. The product list was compared with the code on 2026-12-27. Most of it exists. This plan covers what is missing, so that the parts work together and the platform adapts to each student. The development loop (`/loop /factory-drive`) builds it.

**Owner decisions, 2026-12-27**
- The AI tutor waits until after the launch.
- Usage is recorded in as much detail as our rules allow, with **PostHog EU**. Microsoft Clarity was asked for first, but its documents name no EU storage, one student's data cannot be deleted alone, and it is not meant for sites aimed at under-18s.

**What the list asks for, and what exists**

| Wish | Today | Plan |
|---|---|---|
| Definitions and laws in one place | Built: lessons, formula sheet, search | None |
| Exams from the course and earlier exams | Built, with random numbers | Add an exam on weak topics (task 6) |
| City that grows with study | Replaced by the weekly study islands you approved; merged today | Finish ISL-06 |
| Dashboard: progress and what to improve | Built, but many cards and no exam results | Tasks 5 and 10 |
| Adapts to the student's level | Partly: by topic. Exercises have no difficulty, and hints and time are always sent as 0 | Tasks 1 to 4 |
| Data on use and device | Page visits and device only | Tasks 7 to 9 |
| Simple, calm design; colours with meaning | Design system exists; signed-in pages have no automatic accessibility check | Tasks 10 to 12 |
| Student login | Built | None |
| Teacher login, AI helper | Not for the first release | Later |

## Step 0: finish what is open
1. Merge LRN-08 (#465) and LRN-56 (#463). The session "Math learning platform roadmap" has these; it finishes them.
2. The loop builds ISL-06, then LRN-55 (you approve its privacy text), then PRF-03b.
3. You release to production when no exam is running.

## Step 1: prepare the loop (one PR, you merge it)
The loop may not change its own rules, so this session writes this PR.

- **New `.claude/agents/ux-reviewer.md`**, read-only. It runs the changed pages with the existing Playwright setup (`tests/e2e/support/`), at phone and desktop width, in Swedish and English, and checks: one main action per page, nothing important shown by colour alone, reduced motion respected, keyboard use, encouraging wording after a wrong answer, and only tokens from `apps/web/design/tokens.css`.
- **`.claude/agents/qmath-builder.md`**: the table of skills below.
- **`.claude/skills/factory-drive/SKILL.md`**: start `ux-reviewer` as a third reviewer when a PR changes a student page.
- **`factory/agents/orchestrator.md`**: the goal of this plan, and PostHog EU as the one approved new service.
- **`factory/agents/frontend.md`**: "no third-party trackers" gets one exception: PostHog EU, after consent, bundled from npm.

### Who builds what

| Work | Agent and role | Skills and plugins it uses |
|---|---|---|
| Plan and write tasks | `claude` with the `orchestrator` brief | `factory validate` |
| Pages and design | `qmath-builder`, `frontend` | `vercel:react-best-practices`; `dataviz` for charts |
| API, events, adaptivity | `qmath-builder`, `ts-backend` | `qmath-route`, `qmath-migration`, `supabase-postgres-best-practices` |
| Consent, deletion, privacy | `qmath-builder`, `security` | `qmath-migration`, `security-review` |
| Browser and accessibility tests | `qmath-builder`, `qa` | Playwright in `tests/e2e` |
| Every builder, before it reports | the same agent | `ponytail:ponytail-review` |
| Review of every PR | `conformance-reviewer` and `claude` | `code-review high` |
| Review of student pages | `ux-reviewer` (new) | Playwright screenshots |

No other plugins are needed. The AWS, Stripe and Figma plugins are not used in this plan. At most 3 builders run at a time.

## Step 2: the tasks
Written to `backlog/epics/` with new IDs (LRN-57 and up, USG-01 and up), at most 6 per round. Each is one PR; a task that grows too large is split.

### Round A: adapts to the student
1. **Difficulty on exercises (first, because the team is about to write the course).** Authors choose easy, medium or hard in the CMS and in the course file. Exercises without a level count as medium. It travels in `content.published` as an optional field. Paths: `packages/modules/src/content/`, `apps/admin/features/cms/`, `packages/contracts/`, `docs/operations/authoring-guide.md`.
2. **Record time and hints per answer.** `AttemptSubmission` gets optional `durationSec` and `hintsUsed`, limited to sensible values, because the browser sends them. Replaces the zeros in `packages/modules/src/exams/repo/exams-repo.ts`. Approving this plan approves this contract change. The privacy text goes with it.
3. **Fairer knowledge level.** A right answer after hints counts as partial evidence. `traceMastery` in `adaptive/engine/bkt.ts` already takes a fraction. Time is shown, never used to lower a level. Needs 2.
4. **Practice at the right level.** `selectPracticeItems` in `adaptive/domain/learner.ts` picks easy exercises for a weak topic and harder ones as it grows. After two wrong answers in a row on a topic, the set offers an easier exercise or the lesson that explains it. Needs 1.
5. **Exam results on the dashboard.** Results over time and the topics that cost most points, from `adaptive.exam_summaries`, which is stored today but not shown. Reuses the chart style of `Progress` in `dashboard-view.tsx`.
6. **Practice exam on my weak topics.** A second choice beside the normal exam. The normal exam stays random and the same for all, so its result can be trusted. The draw in `exams/templates/select.ts` prefers weak topics, read through adaptive's exported interface. If adaptive is down, the normal draw is used.

### Round B: see how students use the platform
7. **Decision and legal text first.** ADR-0060 on PostHog EU, plus `dpia.md`, `retention.md`, consent and privacy texts. **You approve the texts; the data protection officer signs them with the rest.** It must settle:
   - usage events: at least a year on the free plan, while our documents say 30 days for PostHog;
   - heatmaps (90 days) are not removed when one student is deleted, so they may carry no ID that leads to a person;
   - PostHog's terms on students aged 13–17, which were not checked;
   - whether today's consent choice covers recordings, or students are asked again. The plan assumes they are asked again.
8. **Deletion before recording.** The `user.deleted` flow in analytics also deletes the person and recordings at PostHog, with retries and a circuit breaker, outside the database transaction. Withdrawn consent stops recording at once.
9. **Recordings, clicks and heatmaps.** The library is bundled and loads only after consent. Typed text is always hidden, also where a typed answer is shown as a formula. Account, sign-in, notes and running exams are never recorded. The CSP allows only the EU hosts needed. Behind a flag in `admin.flags`, off until 7 and 8 are done. If PostHog is down, the site works as usual.

### Round C: simple and calm
10. **Dashboard in one glance.** Today it can show about eight parts. First: next step, today's review and the week's island. The rest opens below. **You approve a mockup before code.**
11. **Review of every student page** by `ux-reviewer`, including a new student's first visit. The result is a ranked list, and the planner turns the best points into at most 6 tasks. It also covers the same colour for the same meaning everywhere, and a calm "what you improved" after a practice set.
12. **Accessibility tests on signed-in pages.** Today Lighthouse checks only pages that work without sign-in. Adds axe checks to `tests/e2e/journeys/student.spec.ts`.

### Order
- Round A: 1 and 2 at the same time, with 5; then 3 and 6; then 4.
- 7 starts with Round A, because it waits for people. 8 follows, then 9.
- 12 can run at any time. 11 and 10 come after 5.

**Launch waits for** step 0, tasks 1 and 7, the course, the legal details and the open rows of `launch-checklist.md`. The other tasks reach students as they are ready. If you want recordings from day one, 8 and 9 join this list.

## Your part
- Start the course after task 1 is merged, or write now and add difficulty afterwards.
- Create a PostHog account in the **EU** region, set a billing limit, and sign its data agreement. 5,000 recordings and 1 million events a month are free.
- Approve the texts (LRN-55, 2 and 7) and the dashboard mockup (10).
- Merge the PR of step 1 and start each production release.

## Later, not in this plan
- **AI tutor:** needs a paid external security test (ADR-0051). First task then: send the open section or exercise, not only the lesson. The API already accepts it; `tutorHref` in `lessons/bundles.ts` sends only the lesson.
- **Teacher accounts**, university licences, payments, and Google, Microsoft and Apple sign-in.
- **Left out on purpose:** our own usage page in the admin app (PostHog has one), and the starting test and fault reports that you did not choose earlier.

## Verification
- `pnpm -C factory factory validate` prints OK after the backlog is written, and `factory next` offers tasks 1, 2, 5 and 7.
- Per task: `factory check <ID>` ends with `OK`, `ci-gate` is green, and all reviews are done.
- After Round A, on the test site with two test students: one with weak and one with strong answers get different exercises, difficulty and next step. The normal exam draws the same way for both.
- After Round B: without consent the browser contacts no PostHog address. With consent a recording appears without typed text. After erasure the person and recordings are gone at PostHog.
- After Round C: axe finds no serious faults on signed-in pages, and `ux-reviewer` has no blocking points.

## First actions after approval
1. Agree with the "Math learning platform roadmap" session that one session drives the loop. It finishes its open PRs first.
2. Write the PR of step 1.
3. Write the tasks of Round A, 7 and 12 to the backlog in a separate PR.
4. After both are merged, you start `/loop /factory-drive` in one session.

## Task IDs (written 2026-12-27)
Task 1 = LRN-57, 2 = LRN-58, 3 = LRN-59, 4 = LRN-60, 5 = LRN-61, 6 = LRN-62, 7 = USG-01, 8 = USG-03 (USG-02 is its consent choice, added because the stored consent had no field for recordings), 9 = USG-04, 12 = LRN-63. Tasks 10 and 11 wait for the dashboard mockup and for LRN-61.
