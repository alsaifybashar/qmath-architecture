import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createNotificationsConsumer } from '@qmath/modules/notifications/events';
import type { Notify } from '@qmath/modules/notifications/events';

type Consume = ReturnType<typeof createNotificationsConsumer>;

// shortcut: the dispatcher (NTF-03) is not built yet. Notifications fail, so their messages stay on the queue and
// reach notifications_events_dlq after 5 reads, to be re-driven (RB-07) once the dispatcher's Notify is wired here.
// Erasure, export, consent and maintenance events do not notify and are applied as usual.
const noDispatcher: Notify = () => Promise.reject(new Error('notifications dispatcher not configured'));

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
    notify: noDispatcher,
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
