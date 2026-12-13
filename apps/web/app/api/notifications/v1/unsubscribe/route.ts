import { MaintenanceChecker } from '@qmath/server';
import { route } from '@qmath/server/next';
import { createModuleDb, maintenanceSource } from '@qmath/modules';
import { createUnsubscribe } from '@qmath/modules/notifications/dispatcher';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

let handler: ReturnType<typeof createUnsubscribe> | undefined;

/** Built on first use so `next build` needs no database settings. */
function unsubscribe(): ReturnType<typeof createUnsubscribe> {
  if (handler) return handler;
  const db = createModuleDb('notifications');
  handler = createUnsubscribe({
    db,
    maintenance: new MaintenanceChecker({ module: 'notifications', load: maintenanceSource(db, 'notifications') }),
    secrets: () => ({
      current: process.env['NOTIFICATIONS_UNSUBSCRIBE_SECRET'] ?? '',
      previous: process.env['NOTIFICATIONS_UNSUBSCRIBE_SECRET_PREVIOUS'],
    }),
  });
  return handler;
}

export const POST = route((request) => unsubscribe()(request));
