import type { Role, TaskSpec } from "../types.js";

export interface WorkerDef {
  name: string;
  title: string;
  srs?: string[];
  adrs?: string[];
  role?: Role;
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
const pascal = (s: string) => s.replace(/(^|-)([a-z])/g, (_m, _d, c: string) => c.toUpperCase());
const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Expands one module into its template tasks. Returns the tasks and a map from symbolic
 * step refs (`EPIC:data`, `EPIC:api`, `EPIC:worker:<name>`, `EPIC:events`, `EPIC:admin-port`,
 * `EPIC:privacy`, `EPIC:obs`, `EPIC:tests`) to concrete task IDs.
 */
export function expandModule(m: ModuleDef, foundationDeps: string[]): { tasks: TaskSpec[]; refs: Map<StepRef, string> } {
  const tasks: TaskSpec[] = [];
  const refs = new Map<StepRef, string>();
  const svc = `services/${m.key}`;
  const stacks = `infra/lib/modules/${m.key}`;
  const pkg = `@qmath/${m.key}`;
  const section = `${ARCH}/README.md#${m.section}`;
  const contractInputs = [`${ARCH}/contracts/api.md#4`, `${ARCH}/contracts/events.md#4`];
  const adrs = m.adrs ?? [];
  const unitGate = `pnpm turbo run lint typecheck test --filter=${pkg}`;
  const synthSvc = `pnpm --filter @qmath/infra exec cdk synth --strict -c env=dev Qmath-dev-${pascal(m.key)}-Svc --quiet`;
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
    title: `${m.title}: ${pascal(m.key)}-Data stack (table${m.data_note ? " and owned stateful resources" : ""})`,
    role: "infra-cdk",
    depends_on: [...foundationDeps],
    owns_paths: [`${stacks}/data*.ts`, `${stacks}/test/data*.ts`],
    inputs: [section, `${ARCH}/README.md#4.4`, `${ARCH}/adr/ADR-0011-dynamodb-table-per-module.md`],
    srs: [...m.srs.slice(0, 2), "NFR-01"],
    description:
      `Use QmathModuleData. Item types from README §4.4 for qmath-{env}-${m.key}. Publish names/ARNs to SSM ` +
      `/qmath/{env}/${m.key}/*. ${m.data_note ?? ""}`.trim(),
    acceptance: [`pnpm --filter @qmath/infra run test -- ${m.key}`],
    done_when: `The ${m.key} Data stack synthesizes with PITR, CMK, RETAIN, cost guard and SSM outputs, covered by assertion tests.`,
    deploys_dev: true,
  });

  const apiId = add(`${m.epic}:api`, {
    title: `${m.title}: ${pascal(m.key)}-Svc stack, ${m.key}-api router and routes`,
    role: "ts-backend",
    depends_on: [dataId, "CON-02", "MONO-04"],
    owns_paths: [`${svc}/package.json`, `${svc}/src/api/**`, `${svc}/src/domain/**`, `${stacks}/svc.ts`],
    inputs: [section, `${ARCH}/contracts/api.md#2`, ...contractInputs.slice(0, 1)],
    srs: m.srs,
    description:
      `Implement every route for ${m.key} in contracts/api.md §4 using @qmath/shared-lambda, @qmath/authz and ` +
      `@qmath/edge-guard. Validate against the OpenAPI types in @qmath/contracts. Health route included. ${m.api_note ?? ""}`.trim(),
    acceptance: [unitGate, synthSvc],
    done_when: `Every ${m.key} route from api.md §4 is implemented, authorized, and unit-tested against the OpenAPI contract.`,
  });

  let lastBuild = apiId;
  const buildIds: string[] = [apiId];
  for (const w of m.workers ?? []) {
    const id = add(`${m.epic}:worker:${w.name}`, {
      title: `${m.title}: ${w.title}`.slice(0, 120),
      role: w.role ?? "ts-backend",
      depends_on: [apiId],
      owns_paths: w.paths ?? [`${svc}/src/${w.name}/**`],
      inputs: [section, ...contractInputs],
      srs: w.srs ?? m.srs,
      adrs: w.adrs ?? adrs,
      description: `${w.title}. Add the function and its wiring to the ${pascal(m.key)}-Svc stack. Follow README ${section.split("#")[1]}.`,
      acceptance: w.acceptance ?? [unitGate],
      done_when: `${w.title} is implemented with unit tests for the happy path, retries/idempotency and failure isolation.`,
    });
    buildIds.push(id);
    lastBuild = id;
  }

  const eventsId = add(`${m.epic}:events`, {
    title: `${m.title}: events (${[m.consumes ? "consumer" : "", m.outbox ? "outbox relay" : "producer"].filter(Boolean).join(" + ")})`,
    role: "ts-backend",
    depends_on: [apiId, "FND-06"],
    owns_paths: [`${svc}/src/events/**`, ...(m.outbox ? [`${svc}/src/outbox/**`] : [])],
    inputs: [section, `${ARCH}/contracts/events.md#2`, `${ARCH}/contracts/events.md#5`, `${ARCH}/adr/ADR-0009-event-backbone.md`,
      ...(m.outbox ? [`${ARCH}/adr/ADR-0010-transactional-outbox.md`] : [])],
    srs: ["NFR-03", "NFR-02"],
    adrs: [...new Set(["ADR-0009", ...(m.outbox ? ["ADR-0010"] : []), ...adrs])],
    description:
      `Produce and consume exactly the detail-types listed for ${m.key} in events.md §5. ` +
      (m.consumes ? `Consumer ${m.key}-events via QmathEventConsumer, idempotent on detail.meta.eventId. ` : "") +
      (m.outbox ? `Critical events go through the OUTBOX# item + ${m.key}-outbox-relay (DynamoDB Stream filtered to OUTBOX#).` : ""),
    acceptance: [unitGate, `pnpm --filter @qmath/contracts run compat -- --module ${m.key}`],
    done_when: `All ${m.key} producer/consumer entries of events.md §5 are implemented and validated against @qmath/contracts schemas.`,
  });

  let adminId: string | undefined;
  if (m.admin_port) {
    adminId = add(`${m.epic}:admin-port`, {
      title: `${m.title}: ${m.key}-admin-port (IAM-invoked by admin-bff only)`,
      role: "ts-backend",
      depends_on: [apiId],
      owns_paths: [`${svc}/src/admin-port/**`],
      inputs: [section, `${ARCH}/README.md#5.11`, `${ARCH}/adr/ADR-0007-admin-api-bff.md`, `${ARCH}/contracts/api.md#4.11`],
      srs: ["FR-ADM-03", "NFR-06"],
      adrs: ["ADR-0007"],
      description: `Admin operations for ${m.key} used by admin-bff. Invoke permission only for the admin-bff role. No student-plane route.`,
      acceptance: [unitGate],
      done_when: `Admin port operations from api.md §4.11 for ${m.key} are implemented with an IAM policy test proving only admin-bff can invoke.`,
    });
  }

  let privacyId: string | undefined;
  if (m.privacy) {
    privacyId = add(`${m.epic}:privacy`, {
      title: `${m.title}: PrivacyParticipant export + erasure handlers and retention`,
      role: "security",
      depends_on: [eventsId, "FND-04"],
      owns_paths: [`${svc}/src/privacy/**`],
      inputs: [`${ARCH}/README.md#11.4`, `${ARCH}/README.md#11.5`, `${ARCH}/contracts/events.md#6`, `${ARCH}/adr/ADR-0019-gdpr-rights-and-retention.md`],
      srs: ["PRV-05", "PRV-04", "FR-AUTH-04"],
      adrs: ["ADR-0019"],
      description: `Export all ${m.key} data for a qmathUserId; erase or tombstone it on user.deleted; emit the gdpr.* completion event. Apply README §11.5 TTLs.`,
      acceptance: [unitGate],
      done_when: `Export returns every ${m.key} item class for a user; erasure leaves no personal data; both are idempotent and tested.`,
    });
  }

  const obsId = add(`${m.epic}:obs`, {
    title: `${m.title}: alarms, dashboard widgets, reserved concurrency and maintenance mode`,
    role: "infra-cdk",
    depends_on: [lastBuild, eventsId, ...(adminId ? [adminId] : []), ...(privacyId ? [privacyId] : [])],
    owns_paths: [`${stacks}/observability.ts`],
    inputs: [`${ARCH}/README.md#13`, `${ARCH}/README.md#8`, section],
    srs: ["NFR-09", "NFR-02", "FR-ADM-06"],
    adrs: ["ADR-0022"],
    acceptance: [`pnpm --filter @qmath/infra run test -- ${m.key}`],
    done_when: `Module alarms (errors, throttles, DLQ > 0) route to the right SNS topics and concurrency matches README §8.`,
  });

  add(`${m.epic}:tests`, {
    title: `${m.title}: contract and dev integration tests`,
    role: "qa",
    depends_on: [obsId, ...buildIds],
    owns_paths: [`${svc}/test/integration/**`],
    inputs: [section, ...contractInputs, `${ARCH}/contracts/events.md#7`],
    srs: m.srs,
    deploys_dev: true,
    acceptance: [unitGate, `pnpm --filter ${pkg} run test:integration`],
    done_when: `Integration tests against dev exercise every route and event for ${m.key}, including a dependency-outage case.`,
  });

  return { tasks, refs };
}
