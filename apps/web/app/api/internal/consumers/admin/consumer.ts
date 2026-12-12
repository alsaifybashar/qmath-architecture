import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
// Relative path until `@qmath/modules` exports `./admin/events` (see .factory/notes.md).
import { createAdminConsumer } from '../../../../../../../packages/modules/dist/admin/events/index.js';

type Consume = ReturnType<typeof createAdminConsumer>;

let consumer: Consume | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): ReturnType<Consume> {
  consumer ??= createAdminConsumer({
    db: createModuleDb('admin'),
    secrets: () => ({
      current: process.env['CONSUMER_SECRET'] ?? '',
      previous: process.env['CONSUMER_SECRET_PREVIOUS'],
    }),
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
    signal: (level, signal, eventId) => logJson({ level, msg: 'admin signal', module: 'admin', eventId, ...signal }),
  });
  return consumer(request);
}
