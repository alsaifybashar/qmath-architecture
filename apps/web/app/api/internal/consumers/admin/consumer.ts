import type { HttpResult } from '@qmath/server';
import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { adminMaintenance, reportAdminError } from '@qmath/modules/admin/ops';
// Relative path until `@qmath/modules` exports `./admin/events` (see .factory/notes.md).
import { createAdminConsumer } from '../../../../../../../packages/modules/dist/admin/events/index.js';
import { consumerSecrets, guardConsumer } from '../../jobs/internal';

let consumer: ((request: Request) => Promise<HttpResult>) | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): Promise<HttpResult> {
  if (!consumer) {
    const db = createModuleDb('admin');
    consumer = guardConsumer(
      'admin',
      (error) => reportAdminError(error),
      createAdminConsumer({
        db,
        secrets: consumerSecrets,
        log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
        signal: (level, signal, eventId) => logJson({ level, msg: 'admin signal', module: 'admin', eventId, ...signal }),
      }),
      // Admin's maintenance state is admin.flags, not a queue message, so gating its drain cannot lock it.
      adminMaintenance(db),
    );
  }
  return consumer(request);
}
