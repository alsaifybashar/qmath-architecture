import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { createContentConsumer } from '@qmath/modules/content/events';
import { s3ExportWriter } from '@qmath/modules/content/privacy';

type Consume = ReturnType<typeof createContentConsumer>;

let consumer: Consume | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): ReturnType<Consume> {
  consumer ??= createContentConsumer({
    db: createModuleDb('content'),
    secrets: () => ({
      current: process.env['CONSUMER_SECRET'] ?? '',
      previous: process.env['CONSUMER_SECRET_PREVIOUS'],
    }),
    writeExportPart: s3ExportWriter(),
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
