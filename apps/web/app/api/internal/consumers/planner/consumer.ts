import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createPlannerConsumer } from '@qmath/modules/planner/events';

type Consume = ReturnType<typeof createPlannerConsumer>;

let consumer: Consume | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): ReturnType<Consume> {
  consumer ??= createPlannerConsumer({
    db: createModuleDb('planner'),
    secrets: () => ({
      current: process.env['CONSUMER_SECRET'] ?? '',
      previous: process.env['CONSUMER_SECRET_PREVIOUS'],
    }),
    // The generic `gdpr-exports` writer; it writes only the object the planner handler hands it.
    writeExportPart: s3ExportWriter(),
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
