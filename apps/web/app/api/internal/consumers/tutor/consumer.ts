import type { HttpResult } from '@qmath/server';
import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createAiGradingConsumer } from '@qmath/modules/tutor/ai-grader';
import { createTutorConsumer } from '@qmath/modules/tutor/events';
import { reportTutorError } from '@qmath/modules/tutor/ops';
import { consumerSecrets, guardConsumer } from '../../jobs/internal';

let consumer: ((request: Request) => Promise<HttpResult>) | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): Promise<HttpResult> {
  if (!consumer) {
    const db = createModuleDb('tutor');
    const log = (entry: object) => logJson({ level: 'info', msg: 'consumer message', ...entry });
    const events = createTutorConsumer({
      db,
      secrets: consumerSecrets,
      // The generic `gdpr-exports` writer; it writes only the object the tutor handler hands it.
      writeExportPart: s3ExportWriter(),
      log,
    });
    const grading = createAiGradingConsumer({ db, secrets: consumerSecrets, log });
    // Both of the tutor's queues: tutor_events first (short), then tutor_ai_grading (model calls). A failure in one
    // does not skip the other; the first error is rethrown after both have run.
    consumer = guardConsumer('tutor', (error) => reportTutorError(error), async (request) => {
      let failure: { error: unknown } | undefined;
      const drain = (fn: (r: Request) => Promise<HttpResult>) =>
        fn(request).then(
          (r) => r.body,
          (error: unknown) => void (failure ??= { error }),
        );
      const body = { events: await drain(events), grading: await drain(grading) };
      if (failure) throw failure.error;
      return { status: 200, body, headers: { 'cache-control': 'no-store' } };
    });
  }
  return consumer(request);
}
