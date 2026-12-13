import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createDispatcher, resendSender, sendEmailBatch } from '@qmath/modules/notifications/dispatcher';
import type { EmailSenderDeps } from '@qmath/modules/notifications/dispatcher';
import { createNotificationsConsumer } from '@qmath/modules/notifications/events';

type Consume = ReturnType<typeof createNotificationsConsumer>;

// shortcut: profile exports no recipient lookup (address and locale by qmathUserId) yet, so student email jobs fail
// here, stay on notifications_email and reach notifications_email_dlq after 5 reads, to be re-driven (RB-07) once it is
// wired. The inbox and the ops email work without it.
const noRecipientLookup: EmailSenderDeps['recipient'] = () => Promise.reject(new Error('recipient lookup not configured'));

let built: { consumer: Consume; email: EmailSenderDeps } | undefined;

function build() {
  const db = createModuleDb('notifications');
  const consumer = createNotificationsConsumer({
    db,
    secrets: () => ({
      current: process.env['CONSUMER_SECRET'] ?? '',
      previous: process.env['CONSUMER_SECRET_PREVIOUS'],
    }),
    // The generic `gdpr-exports` writer; it writes only the object the notifications handler hands it.
    writeExportPart: s3ExportWriter(),
    notify: createDispatcher(),
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  const email: EmailSenderDeps = {
    db,
    send: resendSender({ apiKey: process.env['RESEND_API_KEY'] ?? '', from: process.env['NOTIFICATIONS_EMAIL_FROM'] ?? '' }),
    recipient: noRecipientLookup,
    opsAddress: process.env['OPS_ALERT_EMAIL'],
    appBaseUrl: process.env['APP_BASE_URL'] ?? '',
    unsubscribeSecret: () => ({
      current: process.env['NOTIFICATIONS_UNSUBSCRIBE_SECRET'] ?? '',
      previous: process.env['NOTIFICATIONS_UNSUBSCRIBE_SECRET_PREVIOUS'],
    }),
    log: (entry) => logJson({ level: 'info', msg: 'email job', ...entry }),
  };
  return { consumer, email };
}

/** Built on first use so `next build` needs no database settings. */
export async function consume(request: Request): ReturnType<Consume> {
  const started = Date.now();
  const { consumer, email } = (built ??= build());
  // The consumer checks the bearer token first and throws 401; email goes out only after it passed.
  const events = await consumer(request);
  // maxDuration is 30 s: no send starts after 25 s, so the last one (3 s timeout) ends inside it.
  const sent = await sendEmailBatch(email, started + 25_000);
  return { ...events, body: { events: events.body, email: sent } };
}
