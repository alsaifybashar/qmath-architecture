import type { HttpResult } from '@qmath/server';
import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createAnalyticsConsumer } from '@qmath/modules/analytics/events';
import { reportAnalyticsError } from '@qmath/modules/analytics/ops';
import { consumerSecrets, guardConsumer } from '../../jobs/internal';
import { signupPilotEnabled } from '../../../../../features/account/signup-pilot';

let consumer: ((request: Request) => Promise<HttpResult>) | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): Promise<HttpResult> {
  if (!consumer) {
    const db = createModuleDb('analytics');
    consumer = guardConsumer(
      'analytics',
      (error) => reportAnalyticsError(error),
      createAnalyticsConsumer({
        db,
        secrets: consumerSecrets,
        pauseOptionalTracking: signupPilotEnabled(),
        // The generic `gdpr-exports` writer; it writes only the object the analytics handler hands it.
        writeExportPart: s3ExportWriter(),
        log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
      }),
    );
  }
  return consumer(request);
}
