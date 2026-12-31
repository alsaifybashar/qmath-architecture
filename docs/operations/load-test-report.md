# Load test report (QA-02)

QA-02 is done when the report shows p95 latency per module, no throttling below quota, and a projected monthly cost within 10 % of [hosting-alternatives.md §7](../architecture/hosting-alternatives.md#7-what-it-costs). This page records the **local** run and gives the method for the dev run. Every number below comes from one laptop. **Local numbers do not represent hosted latency or cost.**

| done_when item | Local run | Dev run |
|---|---|---|
| p95 latency per module | Recorded (§3) | **Open**: needs the maintainer's OK for the dev run (§4) |
| No throttling below quota | 0 responses with 429 or 503 (§3) | **Open** |
| Projected monthly cost within 10 % of §7 | Method and a local sanity check (§5) | **Open**: needs the dev run's Vercel and Supabase usage |

## 1. What is tested

The scenarios are in `tests/load/scenarios.js` (k6). Every request is tagged with its module, so the summary gives a p95 for each module.

| Journey | Share of steady sessions | Requests |
|---|---|---|
| Lesson read | 35 % | Static `catalog.json`, `outline.json` and the lesson bundle (`/content/v1/...`); `GET /api/exams/v1/lessons/{id}/exercise-attempts/latest`; `PUT /api/content/v1/progress/lessons/{id}` |
| Exercise submit | 25 % | `POST /api/exams/v1/exercises/{id}/attempts`, once with a numeric answer and once with an mc answer (graded in process) |
| Dashboard | 10 % | `GET /api/profile/v1/me/consent`, `/api/gamification/v1/island`; static `catalog.json` and `outline.json`; `GET /api/content/v1/progress/courses/{id}`, `/api/planner/v1/habits` |
| Island | 5 % | `GET /api/profile/v1/me/consent`, `/api/gamification/v1/island`; static `catalog.json` and `outline.json`; `GET /api/content/v1/progress/courses/{id}`, `/api/adaptive/v1/insights`, `/api/adaptive/v1/dashboard`, and `/api/adaptive/v1/recommendations` when there is a recommendation |
| Planner | 10 % | `GET /api/planner/v1/items`, `POST /api/planner/v1/items`, `GET /api/planner/v1/habits` |
| Tutor quota | 10 % | `GET /api/tutor/v1/quota`. No tutor message is sent, so nothing reaches Bedrock |
| Exam | 5 % | `GET exam-templates`, `POST /api/exams/v1/exams` (Idempotency-Key), `PUT .../answers/{questionId}`, `POST .../submit` (Idempotency-Key), `GET .../result` |

Every signed-in page view also reads `GET /api/notifications/v1/inbox/unread-count`: 3 per lesson read and per exam, 1 per other journey. The run in §3 predates this and read it only on the dashboard.

**The run in §3 used older steps and shares.** Its dashboard journey had 15 % and read `GET /api/profile/v1/me`, `/api/adaptive/v1/dashboard` and `/api/adaptive/v1/recommendations`. It had no island journey, so the insights are not measured yet.

Every page also reads the consent, but only the dashboard and island journeys make that call. Both are modelled for a site with one course. Left out are `client.json`, which every page reads from the CDN, and what the island page reads only for some students or after a click: the check that a recommended exercise can be opened, the exercises that are due for review, the search file, and the numbers under "Show more about my studies".

Every user is synthetic: a random `load-<uuid>@qmath.test` address made through the Auth admin API, then signed in once so the access-token hook assigns a `qm:uid` (`tests/load/users.mjs`). Each k6 VU keeps one student, and there are never more VUs than students, so no student runs two exams at once.

### 1.1 Load model for 1k students

[hosting-alternatives.md §7.1](../architecture/hosting-alternatives.md#71-option-a-line-by-line-usd-per-month) row 1 assumes about 2.5M function invocations a month at 1k students.

- 2.5M a month is about 83k a day. If the peak hour carries 15 % of a day, that is about 12.5k an hour, or 3.5 a second.
- That rate is about **1 student session a second**, at the 2–4 API calls a session that the run measured.
- The exam-deadline spike is **10× that peak** (ADR-0040), and all of it is exam journeys: 10 exam sessions a second, about 80 requests a second.

The 2.5M figure also counts page renders and scheduled jobs. Driving all of it as API calls makes the test stricter than real traffic.

Thresholds come from README §13.1:

- Non-tutor API p95 ≤ 800 ms.
- Exercise check p95 ≤ 1.5 s.
- Exam submit p95 ≤ 2 s.
- Failed requests < 1 %.
- **Zero** 429 or 503 responses. No quota is reached in this mix, so any 429 or 503 is throttling below quota.
- **Zero** dropped iterations, so a run that sends less load than planned fails. The local run in §3 had none: k6 reported no `dropped_iterations` metric.

### 1.2 Profiles

| `PROFILE` | Steady (sessions/s × duration) | Exam spike (sessions/s × duration) | Use |
|---|---|---|---|
| `smoke` | 1 × 3 s, every journey each time | 1 × 2 s | Checks the script |
| `local` | 1 × 3 min | 10 × 1 min | This report |
| `dev` | 1 × 15 min | 10 × 3 min | The dev run (§4) |

## 2. Local run setup

- **Machine:** one Windows laptop running WSL2, 16 vCPU, 29 GB RAM. k6, Next.js, Supabase and Docker all share it.
- **App:** `apps/web` as a production build (`next start`) on `127.0.0.1:3100`, at main `0fb0df4` plus this branch.
- **Database:** the shared local Supabase stack `qmath` (Postgres 17, GoTrue v2.199), reached directly with no pooler. The app connects with each module's own login role.
- **Content:** the synthetic course from `scripts/dev/seed.sql` and the one-question e2e exam, published through the real content publisher and exams consumer.
- **Load:** k6 v1.4.2 in Docker (`grafana/k6@sha256:3656673d…`, the digest is in `local.sh`) with 120 synthetic students.

The run used:

```bash
pnpm --filter @qmath/web build
bash tests/load/local.sh   # PROFILE=local USERS=120 PORT=3100 are the defaults; hold the shared-stack lock while it runs
```

Run it while holding the lock that sessions sharing the local `qmath` stack use. Without it, a database reset by another session could interrupt the run. `local.sh` refuses any Supabase URL that is not `127.0.0.1`. `scenarios.js` and `users.mjs` refuse any target that is not loopback unless `QMATH_LOAD_REMOTE_OK=yes` is set. Output goes to `tests/load/out/`, which git ignores.

## 3. Local results (2026-12-20)

**Local only.** Requests crossed loopback with no network, CDN, TLS or cold starts, and Postgres was not behind Supavisor. The numbers show only that the code paths stay inside their budgets under this concurrency. They are not a prediction for Vercel and Supabase.

The run made 3,661 requests in 241 s:

- 169 steady sessions.
- 613 exam journeys in the spike, about 10.2 a second.

Every threshold passed. The run predates the `--no-usage-report` flag now in `local.sh`, so k6 sent its anonymous usage report (k6 version and run shape, no target URLs or results) to Grafana once. 0 % of requests failed, all 3,681 checks passed, and **0 responses were 429 or 503**.

| Module | Requests | Median | **p95** | p99 | Max |
|---|---|---|---|---|---|
| content (API) | 72 | 49.0 ms | **61.3 ms** | 130.0 ms | 251.1 ms |
| static lesson files (`/content/v1/...`) | 216 | 16.7 ms | **21.3 ms** | 27.6 ms | 44.3 ms |
| exams (steady and spike) | 3,215 | 14.9 ms | **48.4 ms** | 92.2 ms | 231.4 ms |
| adaptive | 48 | 14.8 ms | **38.7 ms** | 42.3 ms | 44.8 ms |
| planner | 42 | 18.8 ms | **59.2 ms** | 68.1 ms | 72.1 ms |
| profile | 24 | 50.1 ms | **65.8 ms** | 82.2 ms | 87.0 ms |
| notifications | 24 | 12.1 ms | **35.7 ms** | 37.1 ms | 37.5 ms |
| tutor (quota only) | 20 | 16.3 ms | **42.6 ms** | 44.0 ms | 44.4 ms |
| **All API** | 3,445 | 15.5 ms | **53.0 ms** (SLO 800 ms) | 89.7 ms | 251.1 ms |
| Exercise attempt | 78 | 27.7 ms | **61.6 ms** (SLO 1.5 s) | 74.8 ms | 106.0 ms |
| Exam submit | 613 | 27.9 ms | **48.6 ms** (SLO 2 s) | 151.4 ms | 227.4 ms |

The steady samples are small, from 20 to 78 requests per module, so their p95 values are rough. The dev run has five times as many steady sessions.

**Not covered:**

- Symbolic (SymPy) grading. The seeded questions are numeric and mc, and the grader was not running.
- AI grading and tutor streaming, so there are no Bedrock calls.
- Billing, gamification and analytics ingest.
- Page renders.

## 4. The dev run (needs the maintainer's OK)

Do not start it before the maintainer approves it. It writes synthetic users and rows to `qmath-dev`, and it counts against the Vercel plan's limits.

**Run size**, counted from the steps in §1 (5.7 requests a session on average, of which 4.3 reach a function; 8 an exam journey):

- 150 synthetic students, `PROFILE=dev`.
- 15 min at 1 session a second, about 900 sessions and 5.1k requests, of which 1.2k are static files.
- Then 3 min of exam spike at 10 sessions a second, about 1,800 exam journeys and 14.4k requests.
- In total about **18k function invocations and 150 sign-ins**, well within the Hobby plan's monthly invocation allowance.

**Preconditions:**

1. **Content:** a published free course on dev with one lesson, a numeric exercise, an mc exercise and a one-question free exam template. Pass their IDs as below. A wrong answer is still graded with a 200 response, so the answer keys do not matter.
2. **Firewall:** README §8 sets per-IP firewall rate limits, such as `/api/exams/*/submit*` at 100 per 5 min. One load generator exceeds them on purpose. For the run, add the generator's IP as a Vercel Firewall bypass, then remove it afterwards. Otherwise the firewall's 429s hide the app's own behaviour. If no rules exist on dev yet, record that in the results.
3. **Auth sign-in limit:** hosted Auth limits sign-ins per IP. Raise the limit for the run in the Supabase dashboard (Auth → Rate Limits) and restore it afterwards. Otherwise `users.mjs` stops at the first 429.
4. **Keys:** `SERVICE_ROLE_KEY` and `ANON_KEY` for qmath-dev come from the dashboard into the shell only. Never commit them or write them to a file in the repo. The service role key is used only to create the test users, never in a request path.
5. **Preview protection:** if the dev deployment is protected, enter its automation bypass secret as `VERCEL_BYPASS`. Leave it empty otherwise.

**Commands:**

```bash
export API_URL=https://<dev-ref>.supabase.co QMATH_LOAD_REMOTE_OK=yes
# Secrets are typed on one hidden line, separated by spaces, so they stay out of shell history and the process list.
read -rs SERVICE_ROLE_KEY ANON_KEY VERCEL_BYPASS; export SERVICE_ROLE_KEY ANON_KEY VERCEL_BYPASS
mkdir -p tests/load/out && node tests/load/users.mjs 150 tests/load/out/users.json
docker run --rm --network host -u "$(id -u)" -e VERCEL_BYPASS -v "$PWD/tests/load:/load:ro" -v "$PWD/tests/load/out:/out" \
  grafana/k6@sha256:3656673de3f30424e8ebcfa46acd9558d83b6a43612d0f668ffeac953950c6c7 run --no-usage-report \
  -e BASE_URL=https://<dev web host> -e PROFILE=dev -e USERS_FILE=/out/users.json -e QMATH_LOAD_REMOTE_OK=yes \
  -e COURSE_ID=<id> -e LESSON_ID=<id> -e NUMERIC_EXERCISE_ID=<id> -e MC_EXERCISE_ID=<id> -e TEMPLATE_ID=<id> \
  --summary-export /out/summary-dev.json /load/scenarios.js
```

**Afterwards:**

- Record in a new §3-style table: the p95 for each module, the throttled count, and the Vercel and Supabase usage for the run window (§5).
- Delete the synthetic Auth users, with the same shell (`API_URL` and `SERVICE_ROLE_KEY` still set). Each token's `sub` is the Auth user ID:
  ```bash
  node -e 'const users = require("./tests/load/out/users.json"); (async () => { for (const { token } of users) {
    const id = JSON.parse(Buffer.from(token.split(".")[1], "base64url")).sub;
    const res = await fetch(`${process.env.API_URL}/auth/v1/admin/users/${id}`, { method: "DELETE",
      headers: { apikey: process.env.SERVICE_ROLE_KEY, authorization: `Bearer ${process.env.SERVICE_ROLE_KEY}` } });
    console.log(id, res.status); } })()'
  ```
  Good: every line ends in `200`. The module rows of these users, keyed by their synthetic `qm:uid`, stay on dev. That is synthetic data only.
- Delete the tokens, then close the shell so the keys go with it: `rm -f tests/load/out/users.json`.

## 5. Cost projection method

The target is [hosting-alternatives.md §7.1](../architecture/hosting-alternatives.md#71-option-a-line-by-line-usd-per-month), option A at 1k students: USD 198 a month, of which 91.5 is platform. This baseline predates ADR-0053: dev is now on the Free plan, so the real total is USD 10 lower. Most of the total is fixed:

- **Fixed (USD 70):** the Vercel Pro fee and the Supabase organization, dev and auth-domain lines.
- **AI (USD 106.5):** set by the AI cap, not by request load. QA-02 does not exercise Bedrock.

Only these lines move with load:

- Row 1, Vercel usage beyond the USD 20 credit.
- Row 3, the Supabase compute size.
- Row 5, disk and egress.

So the projection stays within 10 % (± USD 19.8) exactly when the three conditions below hold. Rows 8–11 (AWS account, email, Sentry, PostHog) are kept at their §7.1 values: request load does not move them at 1k.

**1. Vercel usage at 1k fits the USD 20 credit**, with at most USD 19.8 over it. From the dev run's Vercel usage for the run window, take:

- `cpu_per_inv`: Active CPU seconds ÷ invocations.
- `mem_per_inv`: provisioned memory GB-hours ÷ invocations.

Then project a month at §7.1's own volume, 2.5M invocations (the same figure §1.1 derives the load from):

- Active CPU hours = 2.5M × `cpu_per_inv` ÷ 3,600; memory GB-hours = 2.5M × `mem_per_inv`.
- Price it with the unit prices behind §7.1 row 1: invocations at USD 0.60 per 1M, Active CPU at about USD 0.16 an hour, and memory at the dashboard's rate. Compare the result with the USD 20 credit.

**2. Supabase Small holds.** During the dev spike, Supabase's CPU stays under 70 % and connections stay under the Supavisor pool size. If not, row 3 moves to Medium (+ USD 50), which puts the projection outside 10 %. The 10k column already budgets for that move.

**3. Disk and egress stay in the plan.** Take both from the dev run: database growth (Supabase `pg_database_size` before and after the run) and egress (the Supabase usage page for the run window). Divide each by the run's invocations and multiply by 2.5M. Egress per Vercel invocation is an approximation: static lessons come from the CDN, so they add egress without adding invocations. Disk must stay under 8 GB and egress under 250 GB.

**Local sanity check only**, not a projection:

- Steady sessions made 2.25 API calls and 1.28 static reads each.
- The local mean API time was 22.6 ms of wall time, an upper bound on CPU time.
- At §7.1's own 2.5M invocations, that gives about 2.5M × 0.0226 s ≈ 15.7 CPU-hours, against the 21 hours §7.1 assumes, or about USD 2.5.
- On that rough basis, Vercel usage fits the credit and the total stays at about USD 198. The dev run replaces these numbers with Vercel's measured Active CPU.
