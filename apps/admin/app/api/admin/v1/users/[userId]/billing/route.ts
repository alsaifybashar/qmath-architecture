import { createModuleDb } from '@qmath/modules';
import { createBillingAdmin, createUserBillingHandler } from '@qmath/modules/billing/admin';
import { createStripeAdapter } from '@qmath/modules/billing/stripe';
import { adminApi, route } from '../../../../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

let billing: ReturnType<typeof createUserBillingHandler> | undefined;

// Built on first use so `next build` needs no secrets. Without STRIPE_SECRET_KEY a user with a Stripe customer gets 503.
function handler() {
  const stripe = createStripeAdapter({ secretKey: process.env['STRIPE_SECRET_KEY'], webhookSecret: undefined, appBaseUrl: '' });
  return createUserBillingHandler(adminApi().withAdmin, createBillingAdmin({ db: createModuleDb('billing'), stripe: stripe.admin }));
}

export const GET = route((request, context, args: { params: Promise<{ userId: string }> }) => (billing ??= handler())(request, context, args));
