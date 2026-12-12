import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { cookies } from 'next/headers';
import { MaintenanceChecker, STRIPE_IDEMPOTENCY_TTL_SEC, createIdempotencyRunner } from '@qmath/server';
import { createModuleDb, maintenanceSource, pgIdempotencyStore } from '@qmath/modules';
// Relative path until @qmath/modules exports ./billing (its package.json is outside this task).
import { createBillingApi, parsePlans } from '../../../../../packages/modules/dist/billing/index.js';
import type { BillingApi, StripeGateway } from '../../../../../packages/modules/dist/billing/index.js';
import { route } from '../../../../../packages/server/dist/next/index.js';

// shortcut: no Stripe adapter yet (the SDK is not a dependency), so Checkout and Portal answer 503 BILLING_UNAVAILABLE; wire one in before launch.
const noStripe: StripeGateway = {
  createCheckoutSession: () => Promise.reject(new Error('Stripe adapter not configured')),
  createPortalSession: () => Promise.reject(new Error('Stripe adapter not configured')),
};

let api: BillingApi | undefined;

/** Built on first use so `next build` needs no database settings. */
export function billingApi(): BillingApi {
  if (api) return api;
  const db = createModuleDb('billing');
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? '';
  const plans = parsePlans(process.env['BILLING_PLANS']);
  api = createBillingApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'billing', load: maintenanceSource(db, 'billing') }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'billing'), expiresAfterSeconds: STRIPE_IDEMPOTENCY_TTL_SEC }),
    verifyToken: createTokenVerifier({ supabaseUrl }),
    accessToken: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    stripe: noStripe,
    plans: () => plans,
    configured: () => Boolean(process.env['BILLING_DATABASE_URL'] && supabaseUrl && process.env['SUPABASE_ANON_KEY'] && plans.length > 0),
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
  return api;
}

export { route };
