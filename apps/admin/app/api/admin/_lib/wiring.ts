import { createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { createModuleDb, pgIdempotencyStore } from '@qmath/modules';
import { createBillingAdmin } from '@qmath/modules/billing/admin';
import { createStripeAdapter } from '@qmath/modules/billing/stripe';
import { createProfileAdmin } from '@qmath/modules/profile/admin';
import { createTutorAdmin } from '@qmath/modules/tutor/admin';
import { STRIPE_IDEMPOTENCY_TTL_SEC, createIdempotencyRunner } from '@qmath/server';
import { route } from '@qmath/server/next';
import { cookies } from 'next/headers';
// Relative path until `@qmath/modules` exports `./admin` (see .factory/notes.md).
import { createAdminApi, unavailableHealthPorts } from '../../../../../../packages/modules/dist/admin/index.js';

export { route };

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

let api: ReturnType<typeof createAdminApi> | undefined;

/**
 * The admin module wired once per function instance, and only on first use so `next build` needs no secrets.
 * Ports whose owning module or integration does not exist yet stay on the unavailable default: the health view
 * reports those sources as unknown, and routes that need a module call get 503 DEPENDENCY_UNAVAILABLE.
 */
export function adminApi() {
  api ??= (() => {
    const db = createModuleDb('admin');
    const store = pgIdempotencyStore(db, 'admin');
    return createAdminApi({
      db,
      verifyToken: createTokenVerifier({ supabaseUrl: required('NEXT_PUBLIC_SUPABASE_URL') }),
      sessionToken: async () => sessionAccessToken(createSessionClient(await cookies())),
      idempotency: createIdempotencyRunner({ store }),
      stripeIdempotency: createIdempotencyRunner({ store, expiresAfterSeconds: STRIPE_IDEMPOTENCY_TTL_SEC }),
      healthPorts: unavailableHealthPorts,
      aiSpend: createTutorAdmin({ db: createModuleDb('tutor') }),
      userSupport: createProfileAdmin(createModuleDb('profile')),
      allowedOrigins: (process.env['ADMIN_APP_ORIGINS'] ?? '').split(',').map((o) => o.trim()).filter((o) => o !== ''),
    });
  })();
  return api;
}

let billing: ReturnType<typeof createBillingAdmin> | undefined;

/** Billing's admin port, built on first use like `adminApi`. Without STRIPE_SECRET_KEY its Stripe calls answer 503. */
export function billingAdmin() {
  billing ??= createBillingAdmin({
    db: createModuleDb('billing'),
    stripe: createStripeAdapter({ secretKey: process.env['STRIPE_SECRET_KEY'], webhookSecret: undefined, appBaseUrl: '' }).admin,
  });
  return billing;
}
