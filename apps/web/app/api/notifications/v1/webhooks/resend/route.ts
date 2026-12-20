import { MaintenanceChecker } from '@qmath/server';
import { logJson, route } from '@qmath/server/next';
import { createModuleDb, maintenanceSource } from '@qmath/modules';
import { createResendWebhook } from '@qmath/modules/notifications/email-feedback';
import { reportNotificationsError } from '@qmath/modules/notifications/ops';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

let handle: ReturnType<typeof createResendWebhook> | undefined;

/** Built on first use so `next build` needs no database settings. */
function webhook(): ReturnType<typeof createResendWebhook> {
  if (handle) return handle;
  const db = createModuleDb('notifications');
  handle = createResendWebhook({
    db,
    maintenance: new MaintenanceChecker({ module: 'notifications', load: maintenanceSource(db, 'notifications') }),
    secret: () => process.env['RESEND_WEBHOOK_SECRET'] ?? '',
    log: (entry) => logJson({ level: 'info', msg: 'resend webhook', module: 'notifications', ...entry }),
    misconfigured: () => {
      logJson({ level: 'error', msg: 'RESEND_WEBHOOK_SECRET is not set', module: 'notifications' });
      reportNotificationsError(new Error('RESEND_WEBHOOK_SECRET is not set'));
    },
  });
  return handle;
}

export const POST = route((request) => webhook()(request));
