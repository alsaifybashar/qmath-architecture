import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { createBillingConsumer } from '@qmath/modules/billing/events';
import type { StripeAccounts } from '@qmath/modules/billing/events';
import { s3ExportWriter } from '@qmath/modules/content/privacy';

type Consume = ReturnType<typeof createBillingConsumer>;

// shortcut: no Stripe adapter yet (the SDK is not a dependency), so user.deletion.requested for a user with a live
// subscription and user.deleted for a user with a Stripe customer fail, retry and dead-letter (alerted); wire the adapter in before launch.
const noStripe: StripeAccounts = {
  cancelSubscription: () => Promise.reject(new Error('Stripe adapter not configured')),
  deleteCustomer: () => Promise.reject(new Error('Stripe adapter not configured')),
};

let consumer: Consume | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): ReturnType<Consume> {
  consumer ??= createBillingConsumer({
    db: createModuleDb('billing'),
    secrets: () => ({
      current: process.env['CONSUMER_SECRET'] ?? '',
      previous: process.env['CONSUMER_SECRET_PREVIOUS'],
    }),
    // The generic `gdpr-exports` writer; it writes only the object the billing handler hands it.
    writeExportPart: s3ExportWriter(),
    stripe: noStripe,
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
