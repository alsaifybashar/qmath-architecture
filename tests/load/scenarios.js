// QA-02 load test at the 1k-student profile (k6). Run through local.sh, or for dev as in
// docs/operations/load-test-report.md. Every request is tagged with its module, so the summary gives p95 per module.
//
// Load model (report §2): 1k students make ≈ 2.5M function invocations a month (hosting-alternatives.md §7.1 row 1).
// A peak hour carries ≈ 15 % of a day: ≈ 12.5k invocations/h ≈ 3.5/s, which is ≈ 1 student session a second at
// ≈ 4 API calls a session. The exam-deadline spike is 10× that peak (ADR-0040), all of it exam journeys.
// Tutor: only the quota read. No tutor message is sent, so nothing reaches Bedrock.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';
import { SharedArray } from 'k6/data';

const BASE = __ENV.BASE_URL;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(BASE ?? '') && __ENV.QMATH_LOAD_REMOTE_OK !== 'yes') {
  throw new Error(`${BASE} is not loopback: a remote run needs the maintainer's OK and QMATH_LOAD_REMOTE_OK=yes`);
}
// A protected Vercel preview needs its automation bypass secret (dev run only).
const BYPASS = __ENV.VERCEL_BYPASS ? { 'x-vercel-protection-bypass': __ENV.VERCEL_BYPASS } : {};
const users = new SharedArray('users', () => JSON.parse(open(__ENV.USERS_FILE)));

// Free synthetic content: by default the local seed (scripts/dev/seed.sql and the e2e exam). On dev, pass the IDs of a
// published free course, its first lesson, a numeric and an mc exercise, and a one-question exam template.
const COURSE = __ENV.COURSE_ID ?? '01JDEVSEEDC0VRSE0000000000';
const LESSON = __ENV.LESSON_ID ?? '01JDEVSEED1ESS0N1000000000';
const NUMERIC = __ENV.NUMERIC_EXERCISE_ID ?? '01JDEVSEEDEXERC1SE10000000';
const MC = __ENV.MC_EXERCISE_ID ?? '01JDEVSEEDEXERC1SE20000000';
const TEMPLATE = __ENV.TEMPLATE_ID ?? '01JE2EEXAMT000000000000000';

// local: 3 min at the 1k peak, then a 1 min exam spike. dev: 15 min, then 3 min. smoke: one pass of each journey.
const PROFILES = {
  smoke: { rate: 1, duration: '3s', spikeRate: 1, spikeDuration: '2s', every: true },
  local: { rate: 1, duration: '3m', spikeRate: 10, spikeDuration: '1m' },
  dev: { rate: 1, duration: '15m', spikeRate: 10, spikeDuration: '3m' },
};
const p = PROFILES[__ENV.PROFILE ?? 'local'];
if (p === undefined) throw new Error(`PROFILE must be one of ${Object.keys(PROFILES).join(', ')}`);

// Each VU keeps one student (users[__VU - 1]), so no student runs two exams at once: VUs never exceed the users.
const steadyVUs = Math.floor(users.length / 3);
export const options = {
  scenarios: {
    students: {
      executor: 'constant-arrival-rate', exec: 'session', rate: p.rate, timeUnit: '1s', duration: p.duration,
      preAllocatedVUs: steadyVUs, maxVUs: steadyVUs,
    },
    exam_deadline: {
      executor: 'constant-arrival-rate', exec: 'examDeadline', rate: p.spikeRate, timeUnit: '1s', duration: p.spikeDuration,
      startTime: p.duration, preAllocatedVUs: users.length - steadyVUs, maxVUs: users.length - steadyVUs,
    },
  },
  // README §13.1. Tagged per module, so the summary lists each module's p95 even when a threshold is not its SLO.
  thresholds: {
    http_req_failed: ['rate<0.01'],
    // A run that sends less load than planned (VUs exhausted) fails.
    dropped_iterations: ['count==0'],
    throttled: ['count==0'],
    'http_req_duration{kind:api}': ['p(95)<800'],
    'http_req_duration{name:exercise-attempt}': ['p(95)<1500'],
    'http_req_duration{name:exam-submit}': ['p(95)<2000'],
    ...Object.fromEntries(
      ['content', 'exams', 'adaptive', 'planner', 'gamification', 'tutor', 'profile', 'notifications', 'static'].map((m) => [`http_req_duration{module:${m}}`, ['p(95)>=0']]),
    ),
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
};

// 429 and 503 below quota: rate limits, TUTOR_BUSY, maintenance or an exhausted pool. Any is a failure here.
const throttled = new Counter('throttled');

function call(method, path, body, tags, extra = {}) {
  const user = users[(__VU - 1) % users.length];
  const headers = { authorization: `Bearer ${user.token}`, 'content-type': 'application/json', ...BYPASS, ...extra };
  const kind = path.startsWith('/content/v1/') ? 'static' : 'api';
  const res = http.request(method, `${BASE}${path}`, body === undefined ? null : JSON.stringify(body), {
    headers, tags: { kind, ...tags, module: kind === 'static' ? 'static' : tags.module },
  });
  if (res.status === 429 || res.status === 503) throttled.add(1, { name: tags.name });
  check(res, { [`${tags.name} ${res.status < 300 ? '2xx' : res.status}`]: (r) => r.status < 300 });
  return res;
}
const key = () => crypto.randomUUID();

/** The app shell reads the unread count on every signed-in page view. */
function pageViews(n) {
  for (let i = 0; i < n; i++) {
    call('GET', '/api/notifications/v1/inbox/unread-count', undefined, { module: 'notifications', name: 'unread-count' });
  }
}

function lesson() {
  pageViews(3); // courses, course, lesson
  call('GET', '/content/v1/en/catalog.json', undefined, { name: 'catalog' });
  const outline = call('GET', `/content/v1/en/courses/${COURSE}/outline.json`, undefined, { name: 'outline' });
  const bundle = outline.status === 200 ? outline.json('chapters.0.lessons.0.bundlePath') : undefined;
  if (bundle) call('GET', bundle, undefined, { name: 'lesson-bundle' });
  call('GET', `/api/exams/v1/lessons/${LESSON}/exercise-attempts/latest`, undefined, { module: 'exams', name: 'latest-attempts' });
  call('PUT', `/api/content/v1/progress/lessons/${LESSON}`, { status: 'completed', timeSpentSec: 240 }, { module: 'content', name: 'lesson-progress' });
}

function exercise() {
  pageViews(1);
  call('POST', `/api/exams/v1/exercises/${NUMERIC}/attempts`, { answer: 7 }, { module: 'exams', name: 'exercise-attempt' });
  call('POST', `/api/exams/v1/exercises/${MC}/attempts`, { answer: ['0'] }, { module: 'exams', name: 'exercise-attempt' });
}

function exam() {
  pageViews(3); // exams, attempt, result
  call('GET', `/api/exams/v1/exam-templates?courseId=${COURSE}`, undefined, { module: 'exams', name: 'exam-templates' });
  const started = call('POST', '/api/exams/v1/exams', { templateId: TEMPLATE, mode: 'timed' }, { module: 'exams', name: 'exam-start' },
    { 'idempotency-key': key() });
  if (started.status !== 201 && started.status !== 200) return;
  const attemptId = started.json('attemptId');
  const questionId = started.json('questions.0.questionId');
  call('PUT', `/api/exams/v1/exams/${attemptId}/answers/${questionId}`, { answer: 7 }, { module: 'exams', name: 'exam-save' });
  call('POST', `/api/exams/v1/exams/${attemptId}/submit`, undefined, { module: 'exams', name: 'exam-submit' }, { 'idempotency-key': key() });
  call('GET', `/api/exams/v1/exams/${attemptId}/result`, undefined, { module: 'exams', name: 'exam-result' });
}

/** What the dashboard and the island page both read: the island of the week, and the next lesson of the only course. */
function islandAndNextLesson() {
  pageViews(1);
  call('GET', '/api/profile/v1/me/consent', undefined, { module: 'profile', name: 'consent' });
  call('GET', '/api/gamification/v1/island', undefined, { module: 'gamification', name: 'island' });
  call('GET', '/content/v1/en/catalog.json', undefined, { name: 'catalog' });
  call('GET', `/content/v1/en/courses/${COURSE}/outline.json`, undefined, { name: 'outline' });
  call('GET', `/api/content/v1/progress/courses/${COURSE}`, undefined, { module: 'content', name: 'course-progress' });
}

function dashboard() {
  islandAndNextLesson();
  call('GET', '/api/planner/v1/habits', undefined, { module: 'planner', name: 'habits' });
}

function island() {
  islandAndNextLesson();
  call('GET', '/api/adaptive/v1/insights', undefined, { module: 'adaptive', name: 'insights' });
  const answer = call('GET', '/api/adaptive/v1/dashboard', undefined, { module: 'adaptive', name: 'dashboard' });
  // The page looks for another recommendation only when there is one.
  if (answer.status === 200 && answer.json('topRecommendation')) {
    call('GET', '/api/adaptive/v1/recommendations', undefined, { module: 'adaptive', name: 'recommendations' });
  }
}

function planner() {
  pageViews(1);
  const day = 24 * 3600 * 1000;
  const from = new Date(Date.now() - day).toISOString();
  const to = new Date(Date.now() + 14 * day).toISOString();
  call('GET', `/api/planner/v1/items?from=${from}&to=${to}`, undefined, { module: 'planner', name: 'items' });
  call('POST', '/api/planner/v1/items', { type: 'task', title: 'Load test task', dueAt: new Date(Date.now() + 3 * day).toISOString(), reminders: [] },
    { module: 'planner', name: 'item-create' });
  call('GET', '/api/planner/v1/habits', undefined, { module: 'planner', name: 'habits' });
}

function tutorQuota() {
  pageViews(1);
  const res = call('GET', '/api/tutor/v1/quota', undefined, { module: 'tutor', name: 'quota' });
  if (res.status === 200) check(res, { 'quota not exhausted': (r) => r.json('daily.used') < r.json('daily.limit') });
}

// Session mix for a weekday peak hour.
const MIX = [[0.35, lesson], [0.25, exercise], [0.1, dashboard], [0.05, island], [0.1, planner], [0.1, tutorQuota], [0.05, exam]];
export function session() {
  if (p.every) return MIX.forEach(([, journey]) => journey());
  let r = Math.random();
  for (const [weight, journey] of MIX) {
    if ((r -= weight) < 0) return journey();
  }
  return lesson();
}

export function examDeadline() {
  exam();
  sleep(0.5);
}
