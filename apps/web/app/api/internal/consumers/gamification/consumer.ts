import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createGamificationConsumer } from '@qmath/modules/gamification/events';
import type { CityEngine } from '@qmath/modules/gamification/events';

type Consume = ReturnType<typeof createGamificationConsumer>;

// shortcut: the city engine (GAM-03) waits on the review of the gamification values, so study events fail closed (retried, then dead-lettered, replayable); wire the engine here once it lands.
const engineUnavailable: CityEngine = { apply: () => Promise.reject(new Error('gamification engine is not wired')) };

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
    engine: engineUnavailable,
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
