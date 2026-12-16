import type { HttpResult } from '@qmath/server';
import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createTutorConsumer } from '@qmath/modules/tutor/events';
import { reportTutorError, tutorMaintenance } from '@qmath/modules/tutor/ops';
import { consumerSecrets, guardConsumer } from '../../jobs/internal';

let consumer: ((request: Request) => Promise<HttpResult>) | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): Promise<HttpResult> {
  if (!consumer) {
    const db = createModuleDb('tutor');
    consumer = guardConsumer(
      'tutor',
      tutorMaintenance(db),
      (error) => reportTutorError(error),
      createTutorConsumer({
        db,
        secrets: consumerSecrets,
        // The generic `gdpr-exports` writer; it writes only the object the tutor handler hands it.
        writeExportPart: s3ExportWriter(),
        log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
      }),
    );
  }
  return consumer(request);
}
