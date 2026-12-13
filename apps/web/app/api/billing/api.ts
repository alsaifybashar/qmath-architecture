import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { cookies } from 'next/headers';
import { MaintenanceChecker, STRIPE_IDEMPOTENCY_TTL_SEC, createIdempotencyRunner } from '@qmath/server';
import { createModuleDb, maintenanceSource, pgIdempotencyStore } from '@qmath/modules';
// Relative path until @qmath/modules exports ./billing (its package.json is outside this task).
import { createBillingApi, parsePlans } from '../../../../../packages/modules/dist/billing/index.js';
import type { BillingApi } from '../../../../../packages/modules/dist/billing/index.js';
import { createStripeAdapter } from '@qmath/modules/billing/stripe';
import { errorFields, logJson, route } from '../../../../../packages/server/dist/next/index.js';

let api: BillingApi | undefined;

/** Built on first use so `next build` needs no database settings. */
export function billingApi(): BillingApi {
  if (api) return api;
  const db = createModuleDb('billing');
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? '';
  const stripeKey = process.env['STRIPE_SECRET_KEY'];
  const appBaseUrl = process.env['APP_BASE_URL'] ?? '';
  let plans: ReturnType<typeof parsePlans> = [];
  try {
    plans = parsePlans(process.env['BILLING_PLANS']);
  } catch (error) {
    // An empty list makes health answer 503 instead of every route answering 500.
    logJson({ level: 'error', msg: 'BILLING_PLANS is invalid', ...errorFields(error) });
  }
  api = createBillingApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'billing', load: maintenanceSource(db, 'billing') }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'billing'), expiresAfterSeconds: STRIPE_IDEMPOTENCY_TTL_SEC }),
    verifyToken: createTokenVerifier({ supabaseUrl }),
    accessToken: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    stripe: createStripeAdapter({ secretKey: stripeKey, webhookSecret: process.env['STRIPE_WEBHOOK_SECRET'], appBaseUrl }).gateway,
    plans: () => plans,
    configured: () => Boolean(process.env['BILLING_DATABASE_URL'] && supabaseUrl && process.env['SUPABASE_ANON_KEY'] && stripeKey && appBaseUrl && plans.length > 0),
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
  return api;
}

export { route };
