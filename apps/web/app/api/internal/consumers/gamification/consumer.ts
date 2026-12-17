import type { HttpResult } from '@qmath/server';
import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createCityEngine } from '@qmath/modules/gamification/engine';
import { createGamificationConsumer } from '@qmath/modules/gamification/events';
import { reportGamificationError } from '@qmath/modules/gamification/ops';
import { consumerSecrets, guardConsumer } from '../../jobs/internal';

let consumer: ((request: Request) => Promise<HttpResult>) | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): Promise<HttpResult> {
  consumer ??= guardConsumer(
    'gamification',
    (error) => reportGamificationError(error),
    createGamificationConsumer({
      db: createModuleDb('gamification'),
      secrets: consumerSecrets,
      // The generic `gdpr-exports` writer; it writes only the object the gamification handler hands it.
      writeExportPart: s3ExportWriter(),
      engine: createCityEngine(),
      log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
    }),
  );
  return consumer(request);
}
