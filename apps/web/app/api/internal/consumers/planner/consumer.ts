import type { HttpResult } from '@qmath/server';
import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createPlannerConsumer } from '@qmath/modules/planner/events';
import { reportPlannerError } from '@qmath/modules/planner/ops';
import { consumerSecrets, guardConsumer } from '../../jobs/internal';

let consumer: ((request: Request) => Promise<HttpResult>) | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): Promise<HttpResult> {
  consumer ??= guardConsumer(
    'planner',
    (error) => reportPlannerError(error),
    createPlannerConsumer({
      db: createModuleDb('planner'),
      secrets: consumerSecrets,
      // The generic `gdpr-exports` writer; it writes only the object the planner handler hands it.
      writeExportPart: s3ExportWriter(),
      log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
    }),
  );
  return consumer(request);
}
