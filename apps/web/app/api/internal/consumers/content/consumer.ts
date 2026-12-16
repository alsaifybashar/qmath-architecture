import type { HttpResult } from '@qmath/server';
import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { createContentConsumer } from '@qmath/modules/content/events';
import { contentMaintenance, reportContentError } from '@qmath/modules/content/ops';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { consumerSecrets, guardConsumer } from '../../jobs/internal';

let consumer: ((request: Request) => Promise<HttpResult>) | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): Promise<HttpResult> {
  if (!consumer) {
    const db = createModuleDb('content');
    consumer = guardConsumer(
      'content',
      contentMaintenance(db),
      (error) => reportContentError(error),
      createContentConsumer({
        db,
        secrets: consumerSecrets,
        writeExportPart: s3ExportWriter(),
        log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
      }),
    );
  }
  return consumer(request);
}
