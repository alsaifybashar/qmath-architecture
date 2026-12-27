import type { HttpResult } from '@qmath/server';
import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { createCoursePlan } from '@qmath/modules/content/course-plan';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createAdaptiveConsumer, engineLearner } from '@qmath/modules/adaptive/events';
import { reportAdaptiveError } from '@qmath/modules/adaptive/ops';
import { consumerSecrets, guardConsumer } from '../../jobs/internal';

let consumer: ((request: Request) => Promise<HttpResult>) | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): Promise<HttpResult> {
  if (!consumer) {
    const db = createModuleDb('adaptive');
    consumer = guardConsumer(
      'adaptive',
      (error) => reportAdaptiveError(error),
      createAdaptiveConsumer({
        db,
        secrets: consumerSecrets,
        // The generic `gdpr-exports` writer; it writes only the object the adaptive handler hands it.
        writeExportPart: s3ExportWriter(),
        learner: engineLearner,
        // On content's own role: adaptive never reads content tables (README §4.3).
        topicLinks: createCoursePlan(createModuleDb('content')).topicLinks,
        onError: reportAdaptiveError,
        log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
      }),
    );
  }
  return consumer(request);
}
