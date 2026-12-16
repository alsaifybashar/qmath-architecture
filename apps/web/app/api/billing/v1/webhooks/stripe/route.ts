import { MaintenanceChecker } from '@qmath/server';
import { createModuleDb, maintenanceSource } from '@qmath/modules';
import { createStripeAdapter } from '@qmath/modules/billing/stripe';
import { createStripeWebhook } from '@qmath/modules/billing/stripe-webhook';
import { route } from '../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

let handle: ReturnType<typeof createStripeWebhook> | undefined;

// Built on first use so `next build` needs no database settings. Only the webhook secret is used: no Stripe API call.
function webhook() {
  if (handle) return handle;
  const db = createModuleDb('billing');
  const stripe = createStripeAdapter({ secretKey: undefined, webhookSecret: process.env['STRIPE_WEBHOOK_SECRET'], appBaseUrl: '' });
  handle = createStripeWebhook({
    db,
    maintenance: new MaintenanceChecker({ module: 'billing', load: maintenanceSource(db, 'billing') }),
    verify: stripe.verifyWebhook,
  });
  return handle;
}

export const POST = route((request) => webhook()(request));
