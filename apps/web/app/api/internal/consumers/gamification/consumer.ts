import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createCityEngine } from '@qmath/modules/gamification/engine';
import { createGamificationConsumer } from '@qmath/modules/gamification/events';

type Consume = ReturnType<typeof createGamificationConsumer>;

let consumer: Consume | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): ReturnType<Consume> {
  consumer ??= createGamificationConsumer({
    db: createModuleDb('gamification'),
    secrets: () => ({
      current: process.env['CONSUMER_SECRET'] ?? '',
      previous: process.env['CONSUMER_SECRET_PREVIOUS'],
    }),
    // The generic `gdpr-exports` writer; it writes only the object the gamification handler hands it.
    writeExportPart: s3ExportWriter(),
    engine: createCityEngine(),
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
