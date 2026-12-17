import { studentFromClaims } from '@qmath/authz';
import type { TokenVerifier } from '@qmath/authz';
import { ProblemError, checkMaintenance, hashBody, parseJsonBody, problems, readBody, readIdempotencyKey, resolveLocale } from '@qmath/server';
import type { HttpResult, IdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { isBilling, parseCheckout, parseSync, toSubscription } from '../domain/billing.js';
import type { Plan, StripeGateway } from '../domain/billing.js';
import { grantState } from '../complimentary/index.js';
import * as repo from '../repo/billing-repo.js';

const MODULE = 'billing';
const PRIVATE_HEADERS = { 'cache-control': 'private, no-store' };

export interface ApiContext {
  correlationId: string;
  /** Request headers with lower-case names. */
  headers: Record<string, string>;
}

export interface BillingApiDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  /** Stores keys for 30 d (STRIPE_IDEMPOTENCY_TTL_SEC, api.md §2.5). */
  idempotency: IdempotencyRunner;
  verifyToken: TokenVerifier;
  /** The Supabase access token of the request: `Authorization: Bearer`, else the SSR session cookie. */
  accessToken: (request: Request) => Promise<string | undefined>;
  stripe: StripeGateway;
  plans: () => readonly Plan[];
  /** True when every environment variable the module needs is present. */
  configured: () => boolean;
  version: string;
  now?: () => number;
}

export type BillingHandler<P = undefined> = (request: Request, ctx: ApiContext, params: P) => Promise<HttpResult>;

export function createBillingApi(deps: BillingApiDeps) {
  const now = deps.now ?? Date.now;
  const system = { kind: 'system' } as const;

  async function notInMaintenance(request: Request) {
    const problem = await checkMaintenance(deps.maintenance, MODULE, request.method, new URL(request.url).pathname, now());
    if (problem) throw problem;
  }

  async function authenticate(request: Request) {
    await notInMaintenance(request);
    const claims = await deps.verifyToken(await deps.accessToken(request));
    return { identity: studentFromClaims(claims), actor: { kind: 'student', claims } as const };
  }

  async function callStripe<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof ProblemError) throw error;
      throw problems.billingUnavailable({ cause: error });
    }
  }

  const ok = (body: unknown): HttpResult => ({ status: 200, body, headers: PRIVATE_HEADERS });

  const listPlans: BillingHandler = async (request) => {
    await notInMaintenance(request);
    return { status: 200, body: { plans: deps.plans() }, headers: { 'cache-control': 'no-store' } };
  };

  const getSubscription: BillingHandler = async (request) => {
    const { identity, actor } = await authenticate(request);
    // shortcut: sync=true is validated but served from Postgres; re-read Stripe (1/min) once the BIL-04 processor exists.
    parseSync(new URL(request.url).searchParams.get('sync'));
    const userId = identity.qmathUserId;
    const { row, grant } = await deps.db.run(actor, async (tx) => ({ row: await repo.subscription(tx, userId), grant: await grantState(tx, userId) }));
    return ok(toSubscription(row, grant.until, now()));
  };

  const createCheckoutSession: BillingHandler = async (request, ctx) => {
    const { identity, actor } = await authenticate(request);
    const raw = await readBody(request);
    const body = parseCheckout(parseJsonBody(raw), deps.plans());
    const key = readIdempotencyKey(ctx.headers, true) as string;
    const userId = identity.qmathUserId;
    // The route prefix keeps one key sent to checkout and portal from replaying the other's URL.
    return deps.idempotency({ scope: userId, key: `checkout:${key}`, bodyHash: hashBody(raw) }, async () => {
      const { row, customer } = await deps.db.run(actor, async (tx) => ({
        row: await repo.subscription(tx, userId),
        customer: await repo.stripeCustomerId(tx, userId),
      }));
      if (isBilling(row)) throw problems.conflict({ detail: 'A subscription already exists; change it in the portal' });
      const session = await callStripe(() =>
        deps.stripe.createCheckoutSession({ ...body, userId, stripeCustomerId: customer, idempotencyKey: `checkout:${userId}:${key}` }),
      );
      return ok({ url: session.url });
    });
  };

  const createPortalSession: BillingHandler = async (request, ctx) => {
    const { identity, actor } = await authenticate(request);
    const key = readIdempotencyKey(ctx.headers, false);
    const locale = resolveLocale(ctx.headers['accept-language']);
    const create = async (): Promise<HttpResult> => {
      const customer = await deps.db.run(actor, (tx) => repo.stripeCustomerId(tx, identity.qmathUserId));
      if (!customer) throw problems.notFound({ detail: 'No billing account' });
      const session = await callStripe(() => deps.stripe.createPortalSession({ stripeCustomerId: customer, locale }));
      return ok({ url: session.url });
    };
    return key === undefined ? create() : deps.idempotency({ scope: identity.qmathUserId, key: `portal:${key}`, bodyHash: hashBody('') }, create);
  };

  const getHealth: BillingHandler = async () => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run(system, repo.healthProbe);
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return { status: 200, body: { status: 'ok', module: MODULE, version: deps.version }, headers: { 'cache-control': 'no-store' } };
  };

  return { listPlans, getSubscription, createCheckoutSession, createPortalSession, getHealth };
}

export type BillingApi = ReturnType<typeof createBillingApi>;
