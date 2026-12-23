import { problems, parseJsonBody, readBody, ulid } from '@qmath/server';
import type { HttpResult } from '@qmath/server';
import { setFlag, setMaintenance } from '../domain/config.js';
import type { ConfigContext } from '../domain/config.js';
import { s3ClientConfigPublisher } from '../client-config/index.js';
import type { PublishClientConfig } from '../client-config/index.js';
import { buildCosts } from '../domain/costs.js';
import { parseFlagKey, parseFlagWrite, toFlag } from '../domain/flags.js';
import { parseMaintenanceWrite, parseModuleName, toMaintenanceList } from '../domain/maintenance.js';
import type { AiSpendPort } from '../domain/ports/index.js';
import { assertNoQuery } from '../domain/query.js';
import { monthToDateCosts } from '../repo/costs.js';
import { listFlags } from '../repo/flags.js';
import { listMaintenance } from '../repo/maintenance.js';
import type { AdminContext, WithAdmin } from './with-admin.js';

const ok = (body: unknown): HttpResult => ({ status: 200, body });
const searchOf = (request: Request): URLSearchParams => new URL(request.url).searchParams;

/** Calls into another module's admin interface get 18 s with one attempt (api.md §2.8). */
export const PORT_TIMEOUT_MS = 18_000;

export interface FlagRouteArgs {
  params: Promise<{ flagKey: string }>;
}

export interface MaintenanceRouteArgs {
  params: Promise<{ module: string }>;
}

export interface ConfigHandlerDeps {
  aiSpend: AiSpendPort;
  /** Defaults to the Storage publisher, which logs and skips when its env vars are missing. */
  publishClientConfig?: PublishClientConfig;
  now?: () => number;
  newId?: () => string;
}

async function withTimeout<T>(call: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(problems.dependencyUnavailable({ detail: 'The tutor module did not answer in time' })), ms);
  });
  try {
    return await Promise.race([call, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function nonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Flags, maintenance and costs (FR-ADM-01, -02, -03, -05, -06). Each is wrapped by `route()` in the app. */
export function createConfigHandlers(withAdmin: WithAdmin, deps: ConfigHandlerDeps) {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? ulid;
  const publish = deps.publishClientConfig ?? s3ClientConfigPublisher();
  const configOf = (ctx: AdminContext): ConfigContext => ({ adminId: ctx.admin.adminId, correlationId: ctx.correlationId, newId, now });

  return {
    /** `GET /v1/flags`: admin:admin-super. */
    listFlags: withAdmin({ groups: ['admin-super'], action: 'flag.list' }, async (ctx) => {
      assertNoQuery(searchOf(ctx.request));
      return ok({ items: (await ctx.run((tx) => listFlags(tx))).map(toFlag) });
    }),

    /** `PUT /v1/flags/{flagKey}`: admin:admin-super+stepup. Version-checked, then `config.deployed` in the same transaction. */
    putFlag: withAdmin(
      {
        groups: ['admin-super'],
        stepUp: true,
        action: 'flag.set',
        target: async (_request, { params }: FlagRouteArgs) => ({ type: 'flag', id: parseFlagKey((await params).flagKey) }),
      },
      async (ctx, { params }: FlagRouteArgs) => {
        assertNoQuery(searchOf(ctx.request));
        const key = parseFlagKey((await params).flagKey);
        const raw = await readBody(ctx.request);
        const { enabled } = parseFlagWrite(parseJsonBody(raw));
        return ctx.idempotent(
          `${key}\n${raw}`,
          async () => {
            const { flag, diff, clientConfig } = await ctx.run((tx) => setFlag(tx, configOf(ctx), key, enabled));
            ctx.audit.diff = diff;
            await publish(clientConfig, ctx.correlationId);
            return ok(flag);
          },
          { required: false },
        );
      },
    ),

    /** `GET /v1/maintenance`: admin:admin-support. */
    listMaintenance: withAdmin({ groups: ['admin-support'], action: 'maintenance.list' }, async (ctx) => {
      assertNoQuery(searchOf(ctx.request));
      return ok(toMaintenanceList(await ctx.run((tx) => listMaintenance(tx))));
    }),

    /** `PUT /v1/maintenance/{module}`: admin:admin-super+stepup. Writes `admin.maintenance`, emits `config.deployed`. */
    putMaintenance: withAdmin(
      {
        groups: ['admin-super'],
        stepUp: true,
        action: 'maintenance.set',
        target: async (_request, { params }: MaintenanceRouteArgs) => ({ type: 'module', id: parseModuleName((await params).module) }),
      },
      async (ctx, { params }: MaintenanceRouteArgs) => {
        assertNoQuery(searchOf(ctx.request));
        const module = parseModuleName((await params).module);
        const raw = await readBody(ctx.request);
        const change = parseMaintenanceWrite(parseJsonBody(raw));
        return ctx.idempotent(
          `${module}\n${raw}`,
          async () => {
            const { state, diff, clientConfig } = await ctx.run((tx) => setMaintenance(tx, configOf(ctx), module, change));
            ctx.audit.diff = diff;
            await publish(clientConfig, ctx.correlationId);
            return ok(state);
          },
          { required: false },
        );
      },
    ),

    /** `GET /v1/costs`: admin:admin-super. Month-to-date snapshots plus AI spend from the tutor-owned port. */
    costs: withAdmin({ groups: ['admin-super'], action: 'costs.view' }, async (ctx) => {
      assertNoQuery(searchOf(ctx.request));
      const at = new Date(now());
      const [rows, aiSpend] = await Promise.all([
        ctx.run((tx) => monthToDateCosts(tx, at)),
        withTimeout(deps.aiSpend.monthToDate(at), PORT_TIMEOUT_MS).catch((cause: unknown) => {
          throw problems.dependencyUnavailable({ detail: 'The tutor module could not report the AI spend', cause });
        }),
      ]);
      if (!nonNegative(aiSpend?.spent) || !nonNegative(aiSpend.cap)) throw problems.dependencyUnavailable({ detail: 'The tutor module returned an invalid AI spend' });
      return ok(buildCosts(rows, aiSpend));
    }),
  };
}
