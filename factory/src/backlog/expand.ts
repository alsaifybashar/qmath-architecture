import type { Role, TaskSpec } from "../types.js";

export interface WorkerDef {
  name: string;
  title: string;
  srs?: string[];
  adrs?: string[];
  role?: Role;
  /** Extra dependencies besides the module's api task, e.g. a follow-up task in an epic file. */
  depends_on?: string[];
  /** Route folders under the app's `app/api/` that this worker writes, e.g. `billing/v1/webhooks/stripe`. */
  routes?: string[];
  /** README §7 job names this worker runs through `/api/internal/jobs/{job}` (cron or pg_net). */
  jobs?: string[];
  paths?: string[];
  acceptance?: string[];
}

export interface ModuleDef {
  key: string;
  epic: string;
  title: string;
  section: string;
  wave: number;
  srs: string[];
  adrs?: string[];
  data_note?: string;
  api_note?: string;
  /** Extra inputs for the api, worker and admin-port tasks, e.g. an ADR they must follow. */
  inputs?: string[];
  /** Folders under `apps/admin/app/api/admin/v1/` that hold the routes calling this module's admin port. */
  admin_routes?: string[];
  workers?: WorkerDef[];
  outbox: boolean;
  consumes: boolean;
  admin_port: boolean;
  privacy: boolean;
}

export interface ModulesFile {
  defaults: { foundation_deps: string[] };
  modules: ModuleDef[];
}

/** Symbolic step names other epics may depend on, e.g. `PRF:api`, `TUT:worker:stream`. */
export type StepRef = string;

const ARCH = "docs/architecture";
const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Expands one module into its template tasks (modular monolith on Vercel + Supabase, ADR-0043).
 * Returns the tasks and a map from symbolic step refs (`EPIC:data`, `EPIC:api`, `EPIC:worker:<name>`,
 * `EPIC:events`, `EPIC:admin-port`, `EPIC:privacy`, `EPIC:obs`, `EPIC:tests`) to concrete task IDs.
 *
 * Layout per module (README §3.2): SQL migrations `supabase/migrations/<timestamp>_<key>_<change>.sql` with pgTAP
 * tests in `supabase/tests/<key>/`, module code in `packages/modules/src/<key>/` (package `@qmath/modules`), and thin
 * Next.js route handlers in `apps/web/app/api/<key>/`. The admin module's routes live in the admin app,
 * `apps/admin/app/api/admin/` (README §5.11).
 */
export function expandModule(m: ModuleDef, foundationDeps: string[]): { tasks: TaskSpec[]; refs: Map<StepRef, string> } {
  const tasks: TaskSpec[] = [];
  const refs = new Map<StepRef, string>();
  const mod = `packages/modules/src/${m.key}`;
  const pkg = "@qmath/modules";
  const section = `${ARCH}/README.md#${m.section}`;
  const platform = `${ARCH}/adr/ADR-0043-managed-platform-vercel-supabase.md`;
  const contractInputs = [`${ARCH}/contracts/api.md#4`, `${ARCH}/contracts/events.md#4`];
  const adrs = m.adrs ?? [];
  const unitGate = `pnpm turbo run lint typecheck test --filter=${pkg}`;
  const dbGates = ["pnpm run db:lint", "pnpm run db:test"];
  const adminPlane = m.key === "admin";
  const routeDir = adminPlane ? "apps/admin/app/api/admin" : `apps/web/app/api/${m.key}`;
  const app = adminPlane ? "apps/admin" : "apps/web";
  // Each worker owns only its own route folders, so workers of one module can still run in parallel.
  const workerRoutes = (w: WorkerDef) => [
    ...(w.routes ?? []).map((r) => `${app}/app/api/${r}/**`),
    ...(w.jobs ?? []).map((job) => `${app}/app/api/internal/jobs/${job}/**`),
    ...(w.jobs?.length ? [`supabase/migrations/*_${m.key}_*${w.name}_schedule.sql`] : []),
  ];
  const extraInputs = m.inputs ?? [];
  const appGate = `pnpm turbo run typecheck --filter=${adminPlane ? "@qmath/admin" : "@qmath/web"}`;
  let n = 0;

  const add = (ref: StepRef, t: Omit<TaskSpec, "id" | "epic" | "wave" | "adrs" | "max_attempts" | "deploys_dev"> &
    Partial<Pick<TaskSpec, "adrs" | "deploys_dev">>) => {
    const id = `${m.epic}-${pad(++n)}`;
    refs.set(ref, id);
    tasks.push({
      id,
      epic: m.epic,
      wave: m.wave,
      max_attempts: 3,
      deploys_dev: false,
      ...t,
      adrs: t.adrs ?? adrs,
    });
    return id;
  };

  const dataId = add(`${m.epic}:data`, {
    title: `${m.title}: ${m.key} schema migration, RLS policies and pgTAP tests`,
    role: "platform",
    depends_on: [...foundationDeps],
    owns_paths: [`supabase/migrations/*_${m.key}_*.sql`, `supabase/tests/${m.key}/**`],
    inputs: [section, `${ARCH}/README.md#4.3`, `${ARCH}/README.md#11.5`, platform],
    srs: [...m.srs.slice(0, 2), "NFR-01"],
    adrs: [...new Set(["ADR-0043", ...adrs])],
    description:
      `Create the tables of the ${m.key} schema with ULID keys, tenant_id, created_at/updated_at and the retention ` +
      `columns README ${m.section} needs. Enable RLS on every table; only the ${m.key} module role and the policies for ` +
      `the owning student (qm:uid claim) may read or write. No grant on another module's schema. ` +
      `This is the only task of the module that owns SQL: it also creates ${m.key}.outbox and ${m.key}.processed_events, ` +
      `the ${m.key}_events and ${m.key}_events_dlq queues with the PLT-03 helpers, and the pg_cron retention purge for the ` +
      `module's rows in the README retention schedule. Later tasks that need SQL changes add a new task. ${m.data_note ?? ""}`.trim(),
    acceptance: dbGates,
    done_when: `The ${m.key} migrations apply on a clean database, every table has RLS enabled, the queues and purge job exist, and pgTAP tests prove that no other module role and no other student can read or write its rows.`,
    deploys_dev: true,
  });

  const apiId = add(`${m.epic}:api`, {
    title: `${m.title}: domain logic and /api/${m.key}/v1 route handlers`,
    role: "ts-backend",
    depends_on: [dataId, "CON-02"],
    owns_paths: [`${mod}/index.ts`, `${mod}/api/**`, `${mod}/domain/**`, `${mod}/repo/**`, `${routeDir}/**`],
    inputs: [section, `${ARCH}/README.md#4.2`, `${ARCH}/contracts/api.md#2`, ...contractInputs.slice(0, 1), ...extraInputs],
    srs: m.srs,
    description:
      `Implement every student route for ${m.key} in contracts/api.md §4 as thin Next.js route handlers that call the module's ` +
      `public interface in ${mod}/index.ts. ` +
      `Use @qmath/server (problem+json, correlation id, pagination, idempotency, maintenance) and @qmath/authz. Validate ` +
      `against the OpenAPI types in @qmath/contracts. Include GET /api/${m.key}/v1/health. ${m.api_note ?? ""}`.trim(),
    acceptance: [unitGate, appGate],
    done_when: `Every ${m.key} route from api.md §4 is implemented, authorized from the verified token, and unit-tested against the OpenAPI contract.`,
  });

  let lastBuild = apiId;
  const buildIds: string[] = [apiId];
  for (const w of m.workers ?? []) {
    const id = add(`${m.epic}:worker:${w.name}`, {
      title: `${m.title}: ${w.title}`.slice(0, 120),
      role: w.role ?? "ts-backend",
      depends_on: [apiId, ...(w.depends_on ?? [])],
      owns_paths: w.paths ?? [`${mod}/${w.name}/**`, ...workerRoutes(w)],
      inputs: [section, ...contractInputs, ...extraInputs],
      srs: w.srs ?? m.srs,
      adrs: w.adrs ?? adrs,
      description:
        `${w.title}. It runs as a pgmq consumer, a pg_cron job or a Vercel function/cron, as the title says, ` +
        `and touches only the ${m.key} schema. Follow README ${m.section}.`,
      acceptance: w.acceptance ?? [unitGate, ...(w.routes?.length || w.jobs?.length ? [appGate] : [])],
      done_when: `${w.title} is implemented with unit tests for the happy path, retries/idempotency and failure isolation.`,
    });
    buildIds.push(id);
    lastBuild = id;
  }

  const eventsId = add(`${m.epic}:events`, {
    title: `${m.title}: events (${[m.consumes ? "pgmq consumer" : "", m.outbox ? "outbox" : "producer"].filter(Boolean).join(" + ")})`,
    role: "ts-backend",
    depends_on: [apiId, "CON-03"],
    owns_paths: [`${mod}/events/**`, ...(m.consumes ? [`apps/web/app/api/internal/consumers/${m.key}/**`] : [])],
    inputs: [section, `${ARCH}/README.md#4.4`, `${ARCH}/contracts/events.md#2`, `${ARCH}/contracts/events.md#3`, `${ARCH}/contracts/events.md#5`,
      ...(m.outbox ? [`${ARCH}/adr/ADR-0010-transactional-outbox.md`] : [])],
    srs: ["NFR-03", "NFR-02"],
    adrs: [...new Set(["ADR-0043", ...(m.outbox ? ["ADR-0010"] : []), ...adrs])],
    description:
      `Produce and consume exactly the detail-types listed for ${m.key} in events.md §5, with the @qmath/events helpers (PLT-03). ` +
      `Every event is written as a row in ${m.key}.outbox in the same transaction as the state change. ` +
      (m.consumes ? `Consume the ${m.key}_events queue in POST /api/internal/consumers/${m.key} (called by pg_cron through pg_net), ` +
        `idempotent on meta.eventId, with version guards and tombstone checks; a message read more than 5 times moves to ${m.key}_events_dlq. ` +
        `While the module is in maintenance the route returns 503 MAINTENANCE and reads nothing. ` : ""),
    acceptance: [unitGate, `pnpm --filter @qmath/contracts run compat -- --module ${m.key}`],
    done_when: `All ${m.key} producer/consumer entries of events.md §5 are implemented and validated against @qmath/contracts schemas.`,
  });

  let adminId: string | undefined;
  if (m.admin_port) {
    adminId = add(`${m.epic}:admin-port`, {
      title: `${m.title}: admin port (TypeScript interface used only by the admin app)`,
      role: "ts-backend",
      depends_on: [apiId],
      owns_paths: [`${mod}/admin/**`, ...(m.admin_routes ?? []).map((r) => `apps/admin/app/api/admin/v1/${r}/**`)],
      inputs: [section, `${ARCH}/README.md#5.11`, `${ARCH}/contracts/api.md#4.11`, ...extraInputs],
      srs: ["FR-ADM-03", "NFR-06"],
      adrs: ["ADR-0043"],
      description:
        `Admin operations for ${m.key}, exported from ${mod}/admin and called only by route handlers in apps/admin` +
        (m.admin_routes?.length ? ` (this task also writes them, under apps/admin/app/api/admin/v1/{${m.admin_routes.join(",")}}). ` : ". ") +
        `Each operation takes the verified admin identity, checks its role and writes through the fail-closed audit helper. No student-plane route.`,
      acceptance: [unitGate, ...(m.admin_routes?.length ? ["pnpm turbo run typecheck --filter=@qmath/admin"] : [])],
      done_when: `Admin port operations from api.md §4.11 for ${m.key} are implemented, and a test proves that a student identity cannot call them.`,
    });
  }

  let privacyId: string | undefined;
  if (m.privacy) {
    privacyId = add(`${m.epic}:privacy`, {
      title: `${m.title}: privacy participant (export, erasure) and retention purge`,
      role: "security",
      depends_on: [eventsId],
      owns_paths: [`${mod}/privacy/**`],
      inputs: [`${ARCH}/README.md#11.4`, `${ARCH}/README.md#11.5`, `${ARCH}/contracts/events.md#6`, `${ARCH}/adr/ADR-0019-gdpr-rights-and-retention.md`],
      srs: ["PRV-05", "PRV-04", "FR-AUTH-04"],
      adrs: ["ADR-0019", "ADR-0043"],
      description:
        `Implement the PrivacyParticipant interface from @qmath/events for ${m.key}: export all its data for a qmathUserId; erase or ` +
        `tombstone it on user.deleted; emit the gdpr.* completion event. The retention purge job itself is created by the data task.`,
      acceptance: [unitGate],
      done_when: `Export returns every ${m.key} row class for a user; erasure leaves no personal data; both are idempotent and tested.`,
    });
  }

  const obsId = add(`${m.epic}:obs`, {
    title: `${m.title}: health, maintenance flag, error reporting and fixed-cardinality metrics`,
    role: "ts-backend",
    depends_on: [lastBuild, eventsId, "PLT-07", ...(adminId ? [adminId] : []), ...(privacyId ? [privacyId] : [])],
    owns_paths: [`${mod}/ops/**`],
    inputs: [`${ARCH}/README.md#13`, section, `${ARCH}/contracts/api.md#2`],
    srs: ["NFR-09", "NFR-02", "FR-ADM-06"],
    adrs: ["ADR-0043"],
    acceptance: [unitGate],
    done_when: `The ${m.key} health route checks only Postgres and configuration, maintenance mode returns 503 MAINTENANCE, errors reach Sentry with the module tag, and queue depth/DLQ metrics are reported.`,
  });

  add(`${m.epic}:tests`, {
    title: `${m.title}: contract and integration tests against a local Supabase stack`,
    role: "qa",
    depends_on: [obsId, ...buildIds, "PLT-10"],
    owns_paths: [`packages/modules/test/integration/${m.key}/**`],
    inputs: [section, ...contractInputs, `${ARCH}/contracts/events.md#7`],
    srs: m.srs,
    deploys_dev: true,
    acceptance: [unitGate, `pnpm --filter ${pkg} run test:integration -- ${m.key}`],
    done_when: `Integration tests exercise every route and event for ${m.key} against \`supabase start\`, including a dependency-outage case.`,
  });

  return { tasks, refs };
}
