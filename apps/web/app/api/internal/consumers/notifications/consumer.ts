import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createNotificationsConsumer } from '@qmath/modules/notifications/events';
import type { Notify } from '@qmath/modules/notifications/events';

type Consume = ReturnType<typeof createNotificationsConsumer>;

// shortcut: the dispatcher (NTF-03) is not built yet, so notifications are logged by ID and dropped; wire
// the dispatcher's Notify here when it lands. State (consent, erasure, export, maintenance) is applied regardless.
const dropNotification: Notify = async (_tx, n) =>
  logJson({ level: 'warn', msg: 'notification dropped: no dispatcher', detailType: n.detailType, eventId: n.event.meta.eventId });

let consumer: Consume | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): ReturnType<Consume> {
  consumer ??= createNotificationsConsumer({
    db: createModuleDb('notifications'),
    secrets: () => ({
      current: process.env['CONSUMER_SECRET'] ?? '',
      previous: process.env['CONSUMER_SECRET_PREVIOUS'],
    }),
    // The generic `gdpr-exports` writer; it writes only the object the notifications handler hands it.
    writeExportPart: s3ExportWriter(),
    notify: dropNotification,
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
