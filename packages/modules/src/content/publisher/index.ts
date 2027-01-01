import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import type { Difficulty } from '@qmath/contracts/events';
import { MAX_READS, type Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { toCatalog, type Locale, type OutlineCourse } from '../domain/catalog.js';
import { GRADED_ITEM_TYPES, missingForPublish, QUESTION_PACK_COLUMNS, type QuestionPackRow } from '../domain/question.js';
import { emitContentPublished } from '../events/producers.js';
import { reportContentError } from '../ops/index.js';
import { catalogRows } from '../repo/content-repo.js';
import { buildArtifacts, buildFormulas, buildOutline, buildSearch, PublishRejected, type OutlineLesson, type PublishItem, type SearchRow } from './bundle.js';

export { PublishRejected } from './bundle.js';

const QUEUE = 'content_publish';
const LOCALES: readonly Locale[] = ['en', 'sv'];
/** Longer than one job: Storage writes and a few queries. */
const VISIBILITY_SEC = 60;
/**
 * Stop taking jobs after this long. Inside the route's 60 s when every Storage write takes its full 5 s: 10 s, then a
 * last job of 25 s (bundle, pack, then three batches of public files), then 8 s to restore the public files (3 s for the
 * lock and one batch). That leaves 17 s for the queries.
 */
const DRAIN_BUDGET_MS = 10_000;
/** Held for a whole drain, in its own transaction, so an extra publisher stops before it reads a message. */
const DRAIN_LOCK = `select pg_try_advisory_xact_lock(hashtextextended('content-publisher', 1)) as ok`;
/** Held by the job's own transaction, so two jobs never write the catalogue at once even if a drain loses its lock's connection. */
const JOB_LOCK = `select pg_try_advisory_xact_lock(hashtextextended('content-publisher', 0)) as ok`;
/** The same lock for restoring the public files, which nothing tries again: it waits, then throws. */
const JOB_LOCK_WAIT = `select pg_advisory_xact_lock(hashtextextended('content-publisher', 0))`;
const JOB_LOCK_WAIT_MS = 3_000;

/** Supabase Storage. Keys never start with `/`. */
export interface PublishStore {
  /** `content-published`, served at `/content/v1/{key}` through the Vercel CDN. */
  putPublic(key: string, json: string): Promise<void>;
  /** `content-premium`, private: served at `/content/v1/premium/{key}` only after the entitlement check. */
  putPremium(key: string, json: string): Promise<void>;
  /** A private bucket for tutor context packs and grading packs, read by key and never served. */
  putPrivate(key: string, json: string): Promise<void>;
}

export interface ContentPublisherDeps {
  db: ModuleDb;
  store: PublishStore;
  /** Purges `/content/v1/...` paths from the Vercel cache. Best effort: catalogue and outlines expire after `s-maxage=300` anyway. */
  purge: (paths: string[]) => Promise<void>;
  /** IDs and outcomes only. */
  log?: (entry: { jobId?: string; msgId: string; outcome: PublishOutcome; errorCode?: string }) => void;
  /** A failure no job result shows; the default sends it to Sentry. */
  onError?: (error: unknown) => void;
  now?: () => number;
}

export type PublishOutcome = 'succeeded' | 'skipped' | 'retried' | 'failed' | 'busy';
export type PublishResult = Record<PublishOutcome, number> & { read: number };

interface QueueMessage {
  msg_id: string | number;
  read_ct: number;
  message: unknown;
}

interface JobRow {
  id: string;
  item_id: string;
  version: number;
  action: 'publish' | 'unpublish';
  status: string;
  correlation_id: string | null;
  item_type: PublishItem['itemType'];
  course_id: string | null;
  premium: boolean;
  topic_ids: string[];
  /** The bank question of an exercise or exam question (ADR-0049); an item made before it has its own ID. */
  question_id: string;
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function jobIdOf(message: unknown): string | undefined {
  const id = (message as { jobId?: unknown } | null)?.jobId;
  return typeof id === 'string' && ULID.test(id) ? id : undefined;
}

const archive = (tx: Sql, msgId: string) => tx.query(`select pgmq.archive('${QUEUE}', $1::bigint)`, [msgId]);

/** For a message that can never succeed: the dead-letter queue alarms (README §5.2). */
async function deadLetter(tx: Sql, msg: QueueMessage): Promise<void> {
  await tx.query(`select pgmq.send('${QUEUE}_dlq', $1::jsonb)`, [JSON.stringify(msg.message)]);
  await archive(tx, String(msg.msg_id));
}

/** What a course's static files in one locale are built from: its live lessons, premium ones included. */
async function liveCourse(tx: Sql, courseId: string, locale: Locale): Promise<{ course: OutlineCourse; rows: OutlineLesson[] }> {
  const { rows: courses } = await tx.query<{ slug: string; title: Record<Locale, string> | null; chapters: OutlineCourse['chapters'] }>(
    'select slug, title, chapters from content.courses where id = $1',
    [courseId],
  );
  const { rows } = await tx.query<OutlineLesson>(
    `select i.id as lesson_id, i.premium, v.body, v.content_hash
       from content.items i
       join content.courses c on c.id = i.course_id and c.archived_at is null
       join content.item_versions v
         on v.item_id = i.id and v.locale = $1 and v.status = 'published'
        and v.version = (case $1::text when 'sv' then i.published_version_sv else i.published_version_en end)
      where i.item_type = 'lesson' and i.course_id = $2 and i.unpublished_at is null
      order by i.position, i.id`,
    [locale, courseId],
  );
  return { course: { id: courseId, slug: courses[0]?.slug ?? courseId.toLowerCase(), title: courses[0]?.title?.[locale] ?? null, chapters: courses[0]?.chapters ?? [] }, rows };
}

/** A file at a fixed key, which every job on its course or its language writes again. */
interface PublicFile {
  key: string;
  json: string;
}

/** Writes the files together and returns the paths to purge. */
async function putPublicFiles(store: PublishStore, files: readonly PublicFile[]): Promise<string[]> {
  // All have ended before a failure is thrown, so a late write cannot land on top of restored files.
  // shortcut: Storage can still finish a write we gave up on after 5 s; compare versions if a stale file ever shows up.
  const failed = (await Promise.allSettled(files.map(({ key, json }) => store.putPublic(key, json)))).find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
  return files.map(({ key }) => `/content/v1/${key}`);
}

async function outlineFiles(tx: Sql, courseIds: readonly string[]): Promise<PublicFile[]> {
  const files: PublicFile[] = [];
  for (const courseId of courseIds) {
    for (const locale of LOCALES) {
      const { course, rows } = await liveCourse(tx, courseId, locale);
      files.push({ key: `${locale}/courses/${courseId}/outline.json`, json: JSON.stringify(buildOutline(locale, course, rows)) });
    }
  }
  return files;
}

/**
 * The search files and the formula sheets of `courseIds`.
 *
 * One search file per locale over every course, so the course page finds a lesson without an API call. A lesson has the topics
 * of its live exercises too: the CMS sets topics on exercises, not on lessons.
 */
async function listingFiles(tx: Sql, courseIds: readonly string[]): Promise<PublicFile[]> {
  const files: PublicFile[] = [];
  for (const locale of LOCALES) {
    const { rows } = await tx.query<SearchRow>(
      `with exercise_topics as materialized (
         select v.body ->> 'lessonId' as lesson_id, unnest(e.topic_ids) as topic_id
           from content.items e
           join content.item_versions v on v.item_id = e.id and v.locale = $1 and v.status = 'published'
          where e.item_type = 'exercise' and e.unpublished_at is null
       )
       select i.id as lesson_id, i.course_id, i.premium, coalesce(v.body ->> 'title', '') as title, coalesce(v.body ->> 'markdown', '') as markdown,
              array(select t.title ->> $1::text from content.topics t
                     where t.course_id = i.course_id
                       and (t.id = any(i.topic_ids) or t.id in (select x.topic_id from exercise_topics x where x.lesson_id = i.id))
                     order by t.id) as topics
         from content.items i
         join content.courses c on c.id = i.course_id and c.archived_at is null
         join content.item_versions v
           on v.item_id = i.id and v.locale = $1 and v.status = 'published'
          and v.version = (case $1::text when 'sv' then i.published_version_sv else i.published_version_en end)
        where i.item_type = 'lesson' and i.unpublished_at is null
        order by c.slug, i.position, i.id`,
      [locale],
    );
    files.push({ key: `${locale}/search.json`, json: JSON.stringify(buildSearch(locale, rows)) });
  }
  for (const courseId of courseIds) {
    for (const locale of LOCALES) {
      const { course, rows } = await liveCourse(tx, courseId, locale);
      files.push({ key: `${locale}/courses/${courseId}/formulas.json`, json: JSON.stringify(buildFormulas(locale, course, rows)) });
    }
  }
  return files;
}

async function catalogFiles(tx: Sql): Promise<PublicFile[]> {
  const files: PublicFile[] = [];
  for (const locale of LOCALES) files.push({ key: `${locale}/catalog.json`, json: JSON.stringify(toCatalog(locale, await catalogRows(tx, locale))) });
  return files;
}

/**
 * The content publisher (README §5.2, events.md §3): drains `content_publish`, one `{jobId}` (or `{catalog: true}`, see `rewriteCatalog`) at a time under an advisory
 * lock taken before the first read, so only one publisher runs and the others use up no reads. A job runs in one transaction: it marks the version published, writes the immutable
 * bundle and packs, then the outlines, search files, formula sheets and catalogues, then emits `content.published` and archives the message. Any error
 * rolls the database back, so the job stays as it was, and after the last attempt the public files are written again from it; Storage keys are content-hashed or
 * per-version, so a retry rewrites the same objects. A transient error retries until the fifth read, then the job is
 * `failed` and the message dead-letters on its next read (alarm), also when the fifth attempt died without a trace. A `PublishRejected` fails and dead-letters the job at once.
 */
export function createContentPublisher(deps: ContentPublisherDeps) {
  const now = deps.now ?? Date.now;
  const onError = deps.onError ?? ((error: unknown) => reportContentError(error));
  const system = <T>(fn: (tx: Sql) => Promise<T>) => deps.db.run({ kind: 'system' }, fn);

  async function runJob(tx: Sql, jobId: string, msgId: string): Promise<{ outcome: PublishOutcome; purge: string[] }> {
    const lock = await tx.query<{ ok: boolean }>(JOB_LOCK);
    if (!lock.rows[0]?.ok) return { outcome: 'busy', purge: [] };
    const { rows } = await tx.query<JobRow>(
      `select j.id, j.item_id, j.version, j.action, j.status, j.correlation_id, i.item_type, i.course_id, i.premium, i.topic_ids,
              coalesce(i.question_id, i.id) as question_id
         from content.publish_jobs j join content.items i on i.id = j.item_id
        where j.id = $1 for update of j, i`,
      [jobId],
    );
    const job = rows[0];
    if (!job || job.status === 'succeeded' || job.status === 'failed') {
      await archive(tx, msgId);
      return { outcome: 'skipped', purge: [] };
    }
    if (!job.course_id) throw new PublishRejected('COURSE_REQUIRED');

    let locales: Locale[] = [];
    let contextPackKey: string | undefined;
    let difficulty: Difficulty | undefined;
    let topicIds = job.topic_ids;
    if (job.action === 'publish') {
      // An exam question has both locales at one version (ADR-0045); a lesson version has one.
      const { rows: versions } = await tx.query<{ locale: Locale; status: string; body: Record<string, unknown> }>(
        'select locale, status, body from content.item_versions where item_id = $1 and version = $2 order by locale',
        [job.item_id, job.version],
      );
      if (versions.length === 0 || versions.some((v) => v.status !== 'approved')) throw new PublishRejected('VERSION_NOT_APPROVED');
      locales = versions.map((v) => v.locale);
      // A lesson version has no topics of its own, and neither has a question's version saved before LRN-18: the item keeps its topics.
      topicIds = (versions[0]?.body['topicIds'] as string[] | undefined) ?? job.topic_ids;
      let question: QuestionPackRow | undefined;
      if (GRADED_ITEM_TYPES.includes(job.item_type)) {
        const { rows: questions } = await tx.query<QuestionPackRow & { difficulty: Difficulty | null }>(
          `select ${QUESTION_PACK_COLUMNS}, difficulty from content.questions where question_id = $1 and version = $2`,
          [job.question_id, job.version],
        );
        // The level goes into the event of an exercise, never into a pack.
        if (questions[0]) {
          const { difficulty: level, ...row } = questions[0];
          question = row;
          if (job.item_type === 'exercise') difficulty = level ?? undefined;
        }
        // The admin port checked this when it queued the job, and question versions are never rewritten.
        if (missingForPublish(question).length > 0) throw new PublishRejected('QUESTION_INCOMPLETE');
      }
      // Each locale has its own live version: only the earlier live rows of these locales are superseded.
      await tx.query(`update content.item_versions set status = 'superseded' where item_id = $1 and locale = any($2) and status = 'published'`, [
        job.item_id,
        locales,
      ]);
      const artifacts = buildArtifacts({
        itemId: job.item_id,
        itemType: job.item_type,
        questionId: job.question_id,
        courseId: job.course_id,
        premium: job.premium,
        topicIds,
        version: job.version,
        bodies: Object.fromEntries(versions.map((v) => [v.locale, v.body])),
        ...(question ? { question } : {}),
      });
      if (artifacts.bundle) {
        const { key, json, premium } = artifacts.bundle;
        await (premium ? deps.store.putPremium(key, json) : deps.store.putPublic(key, json));
      }
      for (const pack of [artifacts.contextPack, artifacts.gradingPack]) if (pack) await deps.store.putPrivate(pack.key, pack.json);
      contextPackKey = artifacts.contextPack?.key;
      await tx.query(
        `update content.item_versions set status = 'published', content_hash = $3, context_pack_key = $4, published_at = now()
          where item_id = $1 and version = $2`,
        [job.item_id, job.version, artifacts.contentHash, contextPackKey ?? null],
      );
      // `published_version` stays in step until the contract migration drops it. An exercise moved to another lesson takes
      // the position saved with that version now (ADR-0049), and a question's item its topics.
      await tx.query(
        `update content.items set published_version = $2, unpublished_at = null,
           published_version_en = case when 'en' = any($3) then $2 else published_version_en end,
           published_version_sv = case when 'sv' = any($3) then $2 else published_version_sv end,
           position = coalesce((select (body ->> 'position')::int from content.item_versions where item_id = $1 and version = $2 limit 1), position),
           topic_ids = $4
         where id = $1`,
        [job.item_id, job.version, locales, topicIds],
      );
    } else {
      // The admin port already set `unpublished_at` and emitted content.unpublished. Both locales go offline, so
      // republishing one later cannot bring the other back.
      await tx.query(`update content.item_versions set status = 'superseded' where item_id = $1 and status = 'published'`, [job.item_id]);
      await tx.query('update content.items set published_version = null, published_version_en = null, published_version_sv = null where id = $1', [
        job.item_id,
      ]);
    }

    const lessonCourse = job.item_type === 'lesson' ? [job.course_id] : [];
    const purge = await putPublicFiles(deps.store, await outlineFiles(tx, lessonCourse));
    // An exercise or exam question can bring the first live use of a topic, or take away the last one. Pages match lessons to topics
    // by name, so the search files always come with the catalogues. Those last (README §5.2): until they change, readers keep the previous, still valid, set.
    if (job.item_type === 'lesson' || GRADED_ITEM_TYPES.includes(job.item_type)) {
      purge.push(...(await putPublicFiles(deps.store, await listingFiles(tx, lessonCourse))));
      purge.push(...(await putPublicFiles(deps.store, await catalogFiles(tx))));
    }
    await tx.query(`update content.publish_jobs set status = 'succeeded', error_code = null, finished_at = now() where id = $1`, [jobId]);
    if (locales.length > 0) {
      await emitContentPublished(
        tx,
        {
          itemType: job.item_type,
          itemId: job.item_id,
          version: job.version,
          courseId: job.course_id,
          topicIds,
          locales,
          ...(contextPackKey ? { contextPackKey } : {}),
          ...(difficulty ? { difficulty } : {}),
          publishJobId: jobId,
        },
        { correlationId: job.correlation_id ?? ulid() },
      );
    }
    await archive(tx, msgId);
    return { outcome: 'succeeded', purge };
  }

  /**
   * Jobs that finally fail may already have written their public files, and an admin cannot unpublish what the database never
   * published. So the outlines and formula sheets of their courses, the search files and the catalogues are written again from
   * the rolled-back state, all at once: one that fails does not stop the others. The jobs have failed either way, so an error here is only reported.
   * shortcut: with Storage still down they stay wrong until the next job that writes them (an outline or formula sheet: the next lesson job of its course); retry from a job if that happens.
   */
  async function restorePublicFiles(jobIds: readonly string[]): Promise<void> {
    try {
      const paths = await system(async (tx) => {
        await tx.query(`set local lock_timeout = ${JOB_LOCK_WAIT_MS}`);
        await tx.query(JOB_LOCK_WAIT);
        const { rows } = await tx.query<{ course_id: string }>(
          `select distinct i.course_id from content.publish_jobs j join content.items i on i.id = j.item_id
            where j.id = any($1) and i.item_type = 'lesson' and i.course_id is not null`,
          [jobIds],
        );
        const courseIds = rows.map((r) => r.course_id);
        return putPublicFiles(deps.store, [...(await outlineFiles(tx, courseIds)), ...(await listingFiles(tx, courseIds)), ...(await catalogFiles(tx))]);
      });
      await deps.purge(paths).catch(() => undefined);
    } catch (cause) {
      onError(new Error('The public content files were not restored after a failed publish job', { cause }));
    }
  }

  /**
   * An author changed what the catalogue says of a topic (`{catalog: true}`), and nothing else changed. The search files name
   * topics too and are read together with the catalogue, so they are written with it.
   */
  async function rewriteCatalog(msgId: string): Promise<PublishOutcome> {
    const purge = await system(async (tx) => {
      const lock = await tx.query<{ ok: boolean }>(JOB_LOCK);
      if (!lock.rows[0]?.ok) return undefined;
      const paths = [...(await putPublicFiles(deps.store, await listingFiles(tx, []))), ...(await putPublicFiles(deps.store, await catalogFiles(tx)))];
      await archive(tx, msgId);
      return paths;
    });
    if (!purge) return 'busy';
    await deps.purge(purge).catch(() => undefined);
    return 'succeeded';
  }

  async function handle(msg: QueueMessage): Promise<{ outcome: PublishOutcome; jobId?: string; errorCode?: string }> {
    const msgId = String(msg.msg_id);
    const jobId = jobIdOf(msg.message);
    if ((msg.message as { catalog?: unknown } | null)?.catalog === true) {
      // `content.read_events` dead-letters it after the last read.
      return rewriteCatalog(msgId).then((outcome) => ({ outcome }), () => ({ outcome: 'retried', errorCode: 'PUBLISH_ERROR' }));
    }
    if (!jobId) {
      await system((tx) => deadLetter(tx, msg));
      return { outcome: 'failed', errorCode: 'INVALID_MESSAGE' };
    }
    try {
      const { outcome, purge } = await system((tx) => runJob(tx, jobId, msgId));
      if (purge.length > 0) await deps.purge(purge).catch(() => undefined);
      return { outcome, jobId };
    } catch (error) {
      const rejected = error instanceof PublishRejected;
      const errorCode = rejected ? error.code : 'PUBLISH_ERROR';
      const final = rejected || msg.read_ct >= MAX_READS;
      // A rejected attempt wrote nothing, but an earlier one may have. Before the status, so a crash here leaves the job for nextMessage, which restores them too.
      if (final && (!rejected || msg.read_ct > 1)) await restorePublicFiles([jobId]);
      // If this write fails too, the message comes back after the visibility timeout; nextMessage fails the job after the last read.
      await system(async (tx) => {
        await tx.query(
          `update content.publish_jobs set error_code = $2,
             status = case when $3 then 'failed' else status end, finished_at = case when $3 then now() else finished_at end
           where id = $1 and status in ('queued', 'running')`,
          [jobId, errorCode, final],
        );
        if (rejected) await deadLetter(tx, msg);
      }).catch(() => undefined);
      return { outcome: final ? 'failed' : 'retried', jobId, errorCode };
    }
  }

  /**
   * `content.read_events` dead-letters a message past its last read without telling us, so its job fails first. An
   * array then: no message was read, and the public files of these jobs must be restored.
   */
  const nextMessage = () =>
    system(async (tx) => {
      // No visibility check: under the drain lock, nobody is still working on a message that used its last read.
      const died = await tx.query<{ id: string }>(
        `update content.publish_jobs set status = 'failed', error_code = 'PUBLISH_ERROR', finished_at = now()
          where status in ('queued', 'running')
            and id in (select message ->> 'jobId' from pgmq.q_${QUEUE} where read_ct >= $1)
          returning id`,
        [MAX_READS],
      );
      if (died.rows.length > 0) return died.rows.map((r) => r.id);
      const { rows } = await tx.query<QueueMessage>(`select msg_id, read_ct, message from content.read_events(1, $1, $2, '${QUEUE}')`, [
        VISIBILITY_SEC,
        MAX_READS,
      ]);
      return rows[0];
    });

  return async function drain(): Promise<PublishResult> {
    const result: PublishResult = { read: 0, succeeded: 0, skipped: 0, retried: 0, failed: 0, busy: 0 };
    const deadline = now() + DRAIN_BUDGET_MS;
    await system(async (guard) => {
      while (now() < deadline) {
        // Asked again before every read: it stays ours, and throws if this connection, and so the lock, is gone.
        const lock = await guard.query<{ ok: boolean }>(DRAIN_LOCK);
        if (!lock.rows[0]?.ok) {
          result.busy += 1;
          break;
        }
        const msg = await nextMessage();
        if (Array.isArray(msg)) {
          await restorePublicFiles(msg);
          continue;
        }
        if (!msg) break;
        result.read += 1;
        const { outcome, jobId, errorCode } = await handle(msg);
        result[outcome] += 1;
        deps.log?.({ msgId: String(msg.msg_id), outcome, ...(jobId ? { jobId } : {}), ...(errorCode ? { errorCode } : {}) });
        if (outcome === 'busy') break;
      }
    });
    return result;
  };
}

/** Supabase Storage through its S3 protocol. Packs go to `content-assets`, which is private. */
export function s3PublishStore(
  client: S3Client,
  buckets = { public: 'content-published', premium: 'content-premium', private: 'content-assets' },
): PublishStore {
  const put = async (bucket: string, key: string, json: string) => {
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: json, ContentType: 'application/json' }), {
      abortSignal: AbortSignal.timeout(5_000),
    });
  };
  return {
    putPublic: (key, json) => put(buckets.public, key, json),
    putPremium: (key, json) => put(buckets.premium, key, json),
    putPrivate: (key, json) => put(buckets.private, key, json),
  };
}
