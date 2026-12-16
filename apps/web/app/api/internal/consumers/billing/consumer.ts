import { MaintenanceChecker, type HttpResult } from '@qmath/server';
import { reportError } from '@qmath/server/obs';
import { logJson } from '@qmath/server/next';
import { createModuleDb, maintenanceSource } from '@qmath/modules';
import { createBillingConsumer } from '@qmath/modules/billing/events';
import { createStripeAdapter } from '@qmath/modules/billing/stripe';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { consumerSecrets, guardConsumer } from '../../jobs/internal';

const report = (error: unknown) => reportError(error, { module: 'billing' });

let consumer: ((request: Request) => Promise<HttpResult>) | undefined;

/**
 * Built on first use so `next build` needs no database settings. `billing_stripe` is drained by the `billing-stripe`
 * job, not here: its worst-case batch (48 s) does not fit this route's 30 s budget (ADR-0032).
 */
export function consume(request: Request): Promise<HttpResult> {
  if (!consumer) {
    const db = createModuleDb('billing');
    consumer = guardConsumer(
      'billing',
      new MaintenanceChecker({ module: 'billing', load: maintenanceSource(db, 'billing'), onError: report }),
      report,
      createBillingConsumer({
        db,
        secrets: consumerSecrets,
        // The generic `gdpr-exports` writer; it writes only the object the billing handler hands it.
        writeExportPart: s3ExportWriter(),
        // Cancels subscriptions at deletion request and deletes the Stripe customer at erasure; both skipped on a replay.
        stripe: createStripeAdapter({
          secretKey: process.env['STRIPE_SECRET_KEY'],
          webhookSecret: process.env['STRIPE_WEBHOOK_SECRET'],
          appBaseUrl: process.env['APP_BASE_URL'] ?? '',
        }).accounts,
        log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
      }),
    );
  }
  return consumer(request);
}
