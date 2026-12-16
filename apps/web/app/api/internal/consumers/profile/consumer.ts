import type { HttpResult } from '@qmath/server';
import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { createProfileConsumer } from '@qmath/modules/profile/events';
import { profileMaintenance, reportProfileError } from '@qmath/modules/profile/ops';
import { consumerSecrets, guardConsumer } from '../../jobs/internal';

let consumer: ((request: Request) => Promise<HttpResult>) | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): Promise<HttpResult> {
  if (!consumer) {
    const db = createModuleDb('profile');
    consumer = guardConsumer(
      'profile',
      profileMaintenance(db),
      (error) => reportProfileError(error),
      createProfileConsumer({
        db,
        secrets: consumerSecrets,
        log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
      }),
    );
  }
  return consumer(request);
}
