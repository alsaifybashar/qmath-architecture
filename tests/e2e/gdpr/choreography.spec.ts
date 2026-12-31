import { inflateRawSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { createModuleDb, type ModuleDb } from '@qmath/modules';
import { finalizeErasure, s3ExportStore, type ExportStore, type LedgerEntry } from '@qmath/modules/profile/gdpr-orchestrator';
import { SETTLE, WEB_URL, hasLocalStack, localStack, postInternal, pump, userRows, webIsUp, type Stack } from '../support/stack.js';
import { createStudent, type Student } from '../support/student.js';

// events.md §6: the nine participants plus profile, which orchestrates and erases last. admin, the eleventh module,
// holds no erasable user data (backlog/modules.yaml `privacy: false`; its audit log is kept 2 years, README §11.5).
const ERASED = ['adaptive', 'analytics', 'billing', 'content', 'exams', 'gamification', 'notifications', 'planner', 'profile', 'tutor'];
const PARTICIPANTS = ERASED.filter((m) => m !== 'profile');
// Seeded by scripts/dev/seed.sql: the free lesson "Limits" and its numeric exercise (answer 7).
const LESSON = '01JDEVSEED1ESS0N1000000000';
const EXERCISE = '01JDEVSEEDEXERC1SE10000000';
const NOTE = 'E2E synthetic note <b>as text</b>';
const MARK = '01JE2EMARK0000000000000000';
const QUOTE = 'E2E synthetic passage';

test.describe('GDPR export and erasure choreography (events.md §6)', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(!hasLocalStack, 'Needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

  let stack: Stack;
  let student: Student;
  let profileDb: ModuleDb;
  let exports: ExportStore;
  let pseudoIds: string[] = [];
  let exportRequestId = '';
  let erasureRequestId = '';

  const dsr = async (requestId: string) =>
    (await stack.sql<{ status: string; completed: string[] }>(
      'select status, completed_participants as completed from profile.dsr where request_id = $1',
      [requestId],
    ))[0];
  const authUserExists = async () =>
    (await stack.sql<{ n: number }>('select count(*)::int as n from auth.users where id = $1', [student.authUserId]))[0]?.n === 1;

  test.beforeAll(async () => {
    test.skip(!(await webIsUp()), `Needs the web app at ${WEB_URL}: pnpm dev start`);
    stack = localStack();
    profileDb = createModuleDb('profile', { connectionString: stack.web['PROFILE_DATABASE_URL'] ?? '' });
    exports = s3ExportStore(stack.web);
    // Publishes the seeded course now instead of on the next 30 s tick; a no-op once it is published.
    expect((await postInternal(stack, 'jobs', 'content-publish')).status).toBe(200);
    student = await createStudent(stack);
  });

  test.afterAll(async () => {
    await profileDb?.end();
    await stack?.end();
  });

  test('a synthetic student has data in every module', async () => {
    const { api } = student;
    expect((await api('PATCH', '/api/profile/v1/me', { displayName: 'E2E Synthetic' })).status).toBe(200);
    const consent = { analytics: true, deviceSignals: false, marketingEmail: false, policyVersion: 'e2e-1', bannerHash: 'e2e' };
    expect((await api('PUT', '/api/profile/v1/me/consent', consent)).status).toBe(200);
    // lesson.completed feeds gamification, adaptive, planner and analytics.
    expect((await api('PUT', `/api/content/v1/progress/lessons/${LESSON}`, { status: 'completed', timeSpentSec: 60 })).status).toBe(200);
    expect((await api('PUT', `/api/content/v1/notes/lessons/${LESSON}`, { text: NOTE, version: null })).status).toBe(200);
    expect((await api('PUT', `/api/content/v1/notes/lessons/${LESSON}/bookmark`, { bookmarked: true })).status).toBe(200);
    const mark = { kind: 'highlight', bookId: 'ula', edition: 'e2e', sectionId: 'sec-e2e', startBlock: 'p-1', startOffset: 0, endBlock: 'p-1', endOffset: 21, quote: QUOTE, colour: 'unsure' };
    expect((await api('PUT', `/api/content/v1/annotations/${MARK}`, mark)).status).toBe(200);
    expect((await api('PUT', `/api/content/v1/annotations/${MARK}`, { comment: NOTE, version: null })).status).toBe(200);
    expect((await api('PUT', '/api/content/v1/reading-positions/ula', { sectionId: 'sec-e2e' })).status).toBe(200);
    expect((await api('POST', '/api/planner/v1/items', {
      type: 'task', title: 'E2E synthetic task', dueAt: new Date(Date.now() + 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      reminders: [{ offsetMin: 60, channels: ['inapp'] }],
    })).status).toBe(201);
    const prefs = { reminders: true, digest: false, achievements: true, examResults: true, billing: true, product: false };
    expect((await api('PUT', '/api/notifications/v1/preferences', prefs)).status).toBe(200);
    const conversation = await api('POST', '/api/tutor/v1/conversations', { contextType: 'lesson', contextId: LESSON, locale: 'en' });
    expect(conversation.status).toBe(201);

    // Exams answers once its copy of the published exercise exists; analytics accepts once the consent event arrived.
    await expect(async () => {
      await pump(stack);
      expect((await api('POST', `/api/exams/v1/exercises/${EXERCISE}/attempts`, { answer: 7 })).status).toBe(200);
    }).toPass(SETTLE);
    await expect(async () => {
      await pump(stack);
      const ts = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
      const events = [{ name: 'lesson_viewed', ts, category: 'analytics', sessionId: 'e2e', lessonId: LESSON, props: {} }];
      expect((await api('POST', '/api/analytics/v1/events', { events })).body['accepted']).toBe(1);
    }).toPass(SETTLE);

    // Seeded directly: a tutor answer needs Bedrock, and billing rows come from Stripe. No billing.customers row, because
    // erasing one deletes the Stripe customer through the Stripe API.
    await stack.sql(
      `insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed)
       values (profile.new_ulid(), $1, $2, 'student', 'What is a limit?'), (profile.new_ulid(), $1, $2, 'tutor', 'A synthetic answer.')`,
      [conversation.body['conversationId'], student.userId],
    );
    await stack.sql(
      `with sub as (insert into billing.subscriptions (subscription_id, user_id, stripe_subscription_id, tier, status, stripe_event_created)
                    values (profile.new_ulid(), $1, 'sub_e2e' || profile.new_ulid(), 'premium', 'canceled', now()) returning 1),
            inv as (insert into billing.invoices (invoice_id, user_id, customer_ref, stripe_invoice_id, status, amount_minor, currency, issued_at)
                    values (profile.new_ulid(), $1, profile.new_ulid(), 'in_e2e' || profile.new_ulid(), 'paid', 9900, 'sek', now()) returning 1)
       insert into billing.complimentary_grants (grant_id, user_id, until, granted_by)
       values (profile.new_ulid(), $1, now() + interval '30 days', profile.new_ulid())`,
      [student.userId],
    );

    await expect(async () => {
      await pump(stack);
      pseudoIds = (await stack.sql<{ pseudo_id: string }>('select pseudo_id from analytics.pseudonyms where user_id = $1', [student.userId]))
        .map((r) => r.pseudo_id);
      const rows = await userRows(stack, student.userId, pseudoIds);
      expect(Object.keys(rows).sort()).toEqual(ERASED);
      expect(rows['content']).toMatchObject({ lesson_notes: 1, book_annotations: 1, book_positions: 1 });
    }).toPass(SETTLE);
  });

  test('export: every participant writes its part to gdpr-exports', async () => {
    await student.signIn();
    const requested = await student.api('POST', '/api/profile/v1/me/exports');
    expect(requested.status).toBe(202);
    exportRequestId = String(requested.body['exportRequestId']);

    await expect(async () => {
      await pump(stack);
      expect((await dsr(exportRequestId))?.completed).toEqual(PARTICIPANTS);
    }).toPass(SETTLE);
    const parts = await stack.sql<{ name: string }>(
      "select name from storage.objects where bucket_id = 'gdpr-exports' and name like $1 order by name",
      [`staging/${exportRequestId}/%`],
    );
    expect(parts.map((p) => p.name)).toEqual(PARTICIPANTS.map((m) => `staging/${exportRequestId}/${m}.json`));
    expect((await student.api('GET', `/api/profile/v1/me/exports/${exportRequestId}`)).body['status']).toBe('PROCESSING');
  });

  test('export: the parts are zipped into a download', async () => {
    // Instead of waiting for pg_cron: the gdpr-exports job (every minute while an export is ready to zip).
    await expect(async () => {
      await pump(stack);
      expect((await postInternal(stack, 'jobs', 'gdpr-exports')).status).toBe(200);
      expect((await student.api('GET', `/api/profile/v1/me/exports/${exportRequestId}`)).body['status']).toBe('READY');
    }).toPass({ timeout: 10_000 });
    const ready = (await student.api('GET', `/api/profile/v1/me/exports/${exportRequestId}`)).body;
    expect(Date.parse(String(ready['expiresAt'])) - Date.now()).toBeGreaterThan(6.99 * 86_400_000);
    const download = await fetch(String(ready['downloadUrl']));
    expect(download.status).toBe(200);
    const archive = Buffer.from(await download.arrayBuffer());
    expect(archive.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 3, 4]));
    // The first mention of the name is the file's own header; its data follows at once (packages/modules/src/profile/gdpr-orchestrator/zip.ts).
    const content = JSON.parse(inflateRawSync(archive.subarray(archive.indexOf('content.json') + 'content.json'.length)).toString('utf8')) as { notes: unknown; bookAnnotations: unknown; bookPositions: unknown };
    expect(content.notes).toMatchObject([{ lesson_id: LESSON, note: NOTE, bookmarked: true }]);
    expect(content.bookAnnotations).toMatchObject([{ id: MARK, book_id: 'ula', quote: QUOTE, colour: 'unsure', comment: NOTE }]);
    expect(content.bookPositions).toMatchObject([{ book_id: 'ula', section_id: 'sec-e2e' }]);
    const [event] = await stack.sql<{ data: Record<string, unknown> }>(
      "select envelope -> 'data' as data from profile.outbox where detail_type = 'user.export.ready' and envelope -> 'data' ->> 'exportRequestId' = $1",
      [exportRequestId],
    );
    expect(event?.data).toEqual({ exportRequestId, userId: student.userId, expiresAt: ready['expiresAt'] });
  });

  test('erasure: the request bans the account and starts the 7-day grace', async () => {
    const emailJobs = async () =>
      Number((await stack.sql<{ n: string }>("select total_messages as n from pgmq.metrics('notifications_email')"))[0]?.n);
    const emailJobsBefore = await emailJobs();
    await student.signIn();
    const requested = await student.api('DELETE', '/api/profile/v1/me', { confirm: 'DELETE' });
    expect(requested.status).toBe(202);
    erasureRequestId = String(requested.body['erasureRequestId']);
    expect(Date.parse(String(requested.body['executeAt'])) - Date.now()).toBeGreaterThan(6.99 * 86_400_000);

    const [auth] = await stack.sql<{ banned: boolean }>('select banned_until > now() as banned from auth.users where id = $1', [student.authUserId]);
    expect(auth?.banned).toBe(true);
    await expect(student.signIn()).rejects.toThrow();
    // The access token issued before the ban stays valid until it expires (≤ 1 h).
    expect((await student.api('GET', `/api/profile/v1/me/erasure/${erasureRequestId}`)).body['status']).toBe('GRACE');
    // user.deletion.requested: planner pauses reminders for the grace period.
    await expect(async () => {
      await pump(stack);
      expect((await stack.sql('select 1 from planner.reminder_pauses where user_id = $1', [student.userId])).length).toBe(1);
    }).toPass(SETTLE);
    // notifications queued the confirmation email, and the sender dropped it at the suppression check (createStudent):
    // a job that reached the provider would wait for a retry or be dead-lettered.
    expect(await emailJobs()).toBeGreaterThan(emailJobsBefore);
    await expect(async () => {
      await pump(stack);
      expect((await stack.sql(
        `select 1 from pgmq.q_notifications_email where message ->> 'userId' = $1
         union all select 1 from pgmq.q_notifications_email_dlq where message ->> 'userId' = $1`,
        [student.userId],
      )).length).toBe(0);
    }).toPass(SETTLE);
  });

  test('erasure: after the grace every participant erases the user and acknowledges it', async () => {
    // Instead of waiting 7 days: the grace ends now, and erasure-execute (hourly pg_cron, :05) runs at once.
    await stack.sql("update profile.dsr set execute_at = now() where request_id = $1 and status = 'GRACE'", [erasureRequestId]);
    await stack.sql('select profile.erasure_execute()');
    await expect(async () => {
      await pump(stack);
      expect((await dsr(erasureRequestId))?.completed).toEqual(PARTICIPANTS);
    }).toPass(SETTLE);

    // Every table, content.lesson_notes and content.book_annotations too: a note or mark that was still there would name its module here.
    expect(Object.keys(await userRows(stack, student.userId, pseudoIds))).toEqual(['profile']);
    for (const module of PARTICIPANTS) {
      expect((await stack.sql(`select 1 from ${module}.tombstones where user_id = $1`, [student.userId])).length, module).toBe(1);
    }
  });

  test('erasure: finalisation fails closed while the erasure ledger is unavailable', async () => {
    const unavailable = { put: () => Promise.reject(new Error('ledger unavailable')) };
    await expect(finalizeErasure({ db: profileDb, ledger: unavailable, exports }, erasureRequestId)).rejects.toThrow('ledger unavailable');
    // Step 1 (profile.erase_user_rows) ran; nothing after the ledger write did.
    expect((await dsr(erasureRequestId))?.status).toBe('IN_PROGRESS');
    expect(await authUserExists()).toBe(true);
    expect((await userRows(stack, student.userId, pseudoIds))['profile']).toEqual({ dsr: 1, identity_map: 1 });
  });

  test('erasure: finalisation writes the ledger for every module, then deletes the auth user last', async () => {
    // A stand-in for the Object Lock bucket in the AWS account (s3ErasureLedger): it records the entry, and what still
    // exists at the moment of the write, so the test can check the order of events.md §6.1.
    const writes: { entry: LedgerEntry; authUser: boolean; profileUser: boolean }[] = [];
    const ledger = {
      put: async (entry: LedgerEntry) => {
        const [r] = await stack.sql<{ profile: boolean }>('select exists (select 1 from profile.users where user_id = $1) as profile', [student.userId]);
        writes.push({ entry, authUser: await authUserExists(), profileUser: r?.profile ?? true });
      },
    };
    expect(await finalizeErasure({ db: profileDb, ledger, exports }, erasureRequestId)).toBe('finalized');

    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ entry: { erasureRequestId, qmathUserId: student.userId }, authUser: true, profileUser: false });
    expect([...(writes[0]?.entry.stores ?? [])].sort()).toEqual(ERASED);

    expect(await authUserExists()).toBe(false);
    expect((await dsr(erasureRequestId))?.status).toBe('COMPLETED');
    // What remains is the proof of erasure: the completed tracker (IDs only) and profile.erased.
    expect(await userRows(stack, student.userId, pseudoIds)).toEqual({ profile: { dsr: 1, erased: 1 } });
    for (const module of ERASED) {
      expect((await stack.sql(`select 1 from ${module}.tombstones where user_id = $1`, [student.userId])).length, module).toBe(1);
      const events = await stack.sql<{ detail_type: string }>(
        `select detail_type from ${module}.outbox where envelope -> 'data' ->> 'userId' = $1`,
        [student.userId],
      );
      expect(events.map((e) => e.detail_type), module).toEqual([module === 'profile' ? 'user.erasure.finalized' : 'gdpr.erasure.completed']);
    }
  });

  test('erasure: Supabase Auth keeps no trace of the user', async () => {
    const rows = await stack.sql(
      'select 1 from auth.audit_log_entries where strpos(payload::text, $1) > 0 or strpos(payload::text, $2) > 0',
      [student.authUserId, student.email],
    );
    expect(rows).toHaveLength(0);
  });

  test('erasure: admin consumes user.erasure.finalized', async () => {
    const [finalized] = await stack.sql<{ event_id: string }>(
      "select event_id from profile.outbox where detail_type = 'user.erasure.finalized' and envelope -> 'data' ->> 'userId' = $1",
      [student.userId],
    );
    // A consumer answers 200 even when a handler failed, so check the event was processed.
    await expect(async () => {
      await pump(stack, ['admin']);
      expect((await stack.sql('select 1 from admin.processed_events where event_id = $1', [finalized?.event_id])).length).toBe(1);
    }).toPass(SETTLE);
  });

  test('erasure: no export copy outlives the user', async () => {
    const objects = await stack.sql(
      "select 1 from storage.objects where bucket_id = 'gdpr-exports' and (name like $1 or name = $2)",
      [`staging/${exportRequestId}/%`, `exports/qmath-export-${exportRequestId}.zip`],
    );
    expect(objects).toHaveLength(0);
  });
});
