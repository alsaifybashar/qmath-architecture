import { S3Client } from '@aws-sdk/client-s3';
import { createModuleDb, type ModuleKey } from '@qmath/modules';
import { parsePlans } from '@qmath/modules/billing';
import { endComplimentaryGrants } from '@qmath/modules/billing/complimentary';
import { createStripeAdapter } from '@qmath/modules/billing/stripe';
import { processStripeBatch } from '@qmath/modules/billing/stripe-processor';
import { createCoursePlan } from '@qmath/modules/content/course-plan';
import { createContentPublisher, s3PublishStore } from '@qmath/modules/content/publisher';
import { drainAiRequests, s3ExamArtifacts } from '@qmath/modules/exams/ai';
import { autosubmitSweep } from '@qmath/modules/exams/autosubmit';
import { drainSymbolic, expireDeferredExercises, expirePendingExamItems, httpSymbolicGrader } from '@qmath/modules/exams/symbolic';
import { checkTrackers, runExportJob, s3ErasureLedger, s3ExportStore } from '@qmath/modules/profile/gdpr-orchestrator';
import { adaptiveMaintenance, reportAdaptiveError, reportAdaptiveQueueMetrics } from '@qmath/modules/adaptive/ops';
import { reportAdminQueueMetrics } from '@qmath/modules/admin/ops';
import { billingMaintenance, reportBillingError, reportBillingQueueMetrics } from '@qmath/modules/billing/ops';
import { analyticsMaintenance, reportAnalyticsError, reportAnalyticsQueueMetrics } from '@qmath/modules/analytics/ops';
import { contentMaintenance, reportContentError, reportContentQueueMetrics } from '@qmath/modules/content/ops';
import { examsMaintenance, reportExamsError, reportExamsQueueMetrics } from '@qmath/modules/exams/ops';
import { reportGamificationQueueMetrics } from '@qmath/modules/gamification/ops';
import { reportNotificationsQueueMetrics } from '@qmath/modules/notifications/ops';
import { runStreakAtRisk } from '@qmath/modules/planner/habits';
import { plannerMaintenance, reportPlannerError, reportPlannerQueueMetrics } from '@qmath/modules/planner/ops';
import { runDailyDigest, runReminders } from '@qmath/modules/planner/reminders';
import { profileMaintenance, reportProfileError, reportProfileQueueMetrics } from '@qmath/modules/profile/ops';
import { reportTutorQueueMetrics } from '@qmath/modules/tutor/ops';
import { createLogger, createMetrics, logMetricSink, reportError } from '@qmath/server/obs';
import { awsCredentialsProvider } from '@vercel/functions/oidc';
import { revalidatePath } from 'next/cache';
// Relative paths: these folders have no index for the `@qmath/modules/<module>/<folder>` export.
import { dailyAggregate } from '../../../../../../packages/modules/dist/analytics/daily-aggregate/aggregate.js';
import { reconcileDashboards } from '../../../../../../packages/modules/dist/adaptive/engine/reconcile.js';
import { alertDeadLetters, type Job } from './internal';

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

const dbs = new Map<ModuleKey, ReturnType<typeof createModuleDb>>();
function db(module: ModuleKey): ReturnType<typeof createModuleDb> {
  const existing = dbs.get(module);
  if (existing) return existing;
  // Web uses admin's database only for its queue metrics, through the narrow consumer role (D-01).
  const created = createModuleDb(module, module === 'admin' ? { role: 'qm_admin_consumer' } : {});
  dbs.set(module, created);
  return created;
}
const logger = createLogger({ service: 'web', module: 'jobs' });
const metrics = createMetrics({ sink: logMetricSink(logger), logger });

/** Supabase Storage through its S3 protocol, with the Storage S3 key (never `service_role`). */
const storage = () =>
  new S3Client({
    endpoint: required('SUPABASE_S3_ENDPOINT'),
    region: process.env['SUPABASE_S3_REGION'] ?? 'eu-central-1',
    forcePathStyle: true,
    credentials: { accessKeyId: required('SUPABASE_S3_ACCESS_KEY_ID'), secretAccessKey: required('SUPABASE_S3_SECRET_ACCESS_KEY') },
  });

/** The runtime role in the AWS account, through Vercel OIDC: no long-lived AWS keys (README §10). */
const aws = () => new S3Client({ region: required('AWS_REGION'), credentials: awsCredentialsProvider({ roleArn: required('AWS_ROLE_ARN') }) });

// One checker per module, so its jobs share the 30 s cache. queue-metrics has none: it must keep reporting during maintenance.
const paused = {
  content: contentMaintenance(db('content')),
  exams: examsMaintenance(db('exams')),
  profile: profileMaintenance(db('profile')),
  analytics: analyticsMaintenance(db('analytics')),
  adaptive: adaptiveMaintenance(db('adaptive')),
  billing: billingMaintenance(db('billing')),
  planner: plannerMaintenance(db('planner')),
};

const QUEUE_METRICS = [
  ['profile', reportProfileQueueMetrics], ['content', reportContentQueueMetrics], ['exams', reportExamsQueueMetrics],
  ['tutor', reportTutorQueueMetrics], ['analytics', reportAnalyticsQueueMetrics], ['adaptive', reportAdaptiveQueueMetrics],
  ['notifications', reportNotificationsQueueMetrics], ['admin', reportAdminQueueMetrics], ['planner', reportPlannerQueueMetrics],
  ['gamification', reportGamificationQueueMetrics], ['billing', reportBillingQueueMetrics],
] as const;

/** Built on first use, so `next build` needs no settings and a variable one job lacks cannot fail another job. */
function once<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

const publish = once(() =>
  createContentPublisher({
    db: db('content'),
    store: s3PublishStore(storage()),
    // Best effort: catalogue and outlines expire after s-maxage=300 anyway (README §5.2).
    purge: async (paths) => paths.forEach((path) => revalidatePath(path)),
    log: (entry) => logger.info('publish job', { ...entry }),
  }),
);
// One instance per function instance, so the breaker remembers failures across runs.
const grader = once(() => httpSymbolicGrader({ url: required('GRADER_URL'), secret: required('GRADER_SECRET') }));
const ledger = once(() => s3ErasureLedger(aws(), required('AUDIT_BUCKET')));
const exportStore = once(() => s3ExportStore());
// One instance per function instance, so the Storage breaker remembers failures across runs.
const examArtifacts = once(() => s3ExamArtifacts());
const stripe = once(() => ({
  stripe: createStripeAdapter({
    secretKey: required('STRIPE_SECRET_KEY'),
    webhookSecret: process.env['STRIPE_WEBHOOK_SECRET'],
    appBaseUrl: process.env['APP_BASE_URL'] ?? '',
  }).reader,
  plans: parsePlans(process.env['BILLING_PLANS']),
}));

export const jobs: Record<string, Job> = {
  'content-publish': { run: () => publish()(), report: (e) => reportContentError(e), maintenance: paused.content },
  'exam-autosubmit': {
    run: () => autosubmitSweep(db('exams'), { onError: (_attemptId, e) => reportExamsError(e) }),
    report: (e) => reportExamsError(e),
    maintenance: paused.exams,
  },
  // ADR-0032: batches of 20 grader calls (5 s each) until the queue is empty or 20 s have passed; then deferred
  // exercise checks and symbolic exam items older than 7 days become NOT_GRADED (F-10).
  'exams-symbolic': {
    run: async () => ({
      ...(await drainSymbolic({ db: db('exams'), grader: grader(), log: (entry) => logger.info('symbolic grade', { ...entry }) })),
      expired: await expireDeferredExercises(db('exams')),
      expiredExams: await expirePendingExamItems(db('exams')),
    }),
    report: (e) => reportExamsError(e),
    maintenance: paused.exams,
  },
  // README §5.4: stores queued AI-graded answers in exam-artifacts, then emits ai.grading.requested.
  'exams-ai-requests': {
    run: () => drainAiRequests({ db: db('exams'), artifacts: examArtifacts(), log: (entry) => logger.info('ai grading request', { ...entry }) }),
    report: (e) => reportExamsError(e),
    maintenance: paused.exams,
  },
  // Also what finalises erasures once every participant has acknowledged them (events.md §6.1).
  'gdpr-tracker-check': {
    run: () =>
      checkTrackers({ db: db('profile'), ledger: ledger(), exports: exportStore(), alert: (alert) => logger.warn('gdpr tracker alert', { type: 'gdpr_tracker_alert', ...alert }) }),
    report: (e) => reportProfileError(e),
    maintenance: paused.profile,
  },
  // events.md §6.2: zips finished exports (READY, user.export.ready), then deletes those past their 7 days (EXPIRED).
  'gdpr-exports': {
    run: () => runExportJob({ db: db('profile'), exports: exportStore(), onError: (_id, e) => reportProfileError(e) }),
    report: (e) => reportProfileError(e),
    maintenance: paused.profile,
  },
  // events.md §6.1: pg_cron runs the sweep and calls this only when an account failed; the count is the profile role's to read.
  'profile-inactivity': {
    run: async () => {
      const { rows } = await db('profile').run({ kind: 'system' }, (tx) => tx.query<{ failures: number }>('select failures from profile.inactivity_runs'));
      const failures = rows[0]?.failures ?? 0;
      if (failures > 0) reportProfileError(new Error(`profile-inactivity: ${failures} account(s) failed`));
      return { failures };
    },
    report: (e) => reportProfileError(e),
    maintenance: paused.profile,
  },
  'queue-metrics': {
    // Each reporter sends its own failure to Sentry with its module tag.
    run: async () => {
      const settled = await Promise.allSettled(QUEUE_METRICS.map(([module, report]) => report({ db: db(module), metrics, logger })));
      alertDeadLetters(QUEUE_METRICS.map(([module]) => module), settled);
      return Object.fromEntries(QUEUE_METRICS.map(([module], i) => [module, settled[i]?.status === 'fulfilled' ? 'ok' : 'failed']));
    },
    report: (e) => reportError(e, { module: 'admin' }),
  },
  'analytics-daily-aggregate': {
    run: () => dailyAggregate(db('analytics'), { onError: (_day, e) => reportAnalyticsError(e) }),
    report: (e) => reportAnalyticsError(e),
    maintenance: paused.analytics,
  },
  'adaptive-reconcile': {
    run: () => reconcileDashboards(db('adaptive'), { topicLinks: createCoursePlan(db('content')).topicLinks, onError: (_userId, e) => reportAdaptiveError(e) }),
    report: (e) => reportAdaptiveError(e),
    maintenance: paused.adaptive,
  },
  // One batch per call: 4 messages x 12 s worst case (two Stripe reads at 3 s x 2) stays inside maxDuration (ADR-0032).
  'billing-stripe': {
    run: () => processStripeBatch({ db: db('billing'), ...stripe(), log: (entry) => logger.info('stripe event', { ...entry }) }),
    report: (e) => reportBillingError(e),
    maintenance: paused.billing,
  },
  'billing-complimentary': { run: () => endComplimentaryGrants(db('billing')), report: (e) => reportBillingError(e), maintenance: paused.billing },
  'planner-reminders': { run: () => runReminders(db('planner')), report: (e) => reportPlannerError(e), maintenance: paused.planner },
  // Hourly; each acts only in its Europe/Stockholm hour (06:30 digest, 19:00 streak-at-risk), so DST needs no reschedule.
  'planner-daily-digest': { run: () => runDailyDigest(db('planner')), report: (e) => reportPlannerError(e), maintenance: paused.planner },
  'streak-at-risk': { run: () => runStreakAtRisk(db('planner')), report: (e) => reportPlannerError(e), maintenance: paused.planner },
};
