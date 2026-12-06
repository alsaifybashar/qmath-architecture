import { describe, expect, it } from "vitest";
import { dependentsOf, findCycle, ordered, topoOrder } from "../src/scheduler/graph.js";
import { literalPrefix, pathSetsOverlap, patternsOverlap } from "../src/scheduler/paths.js";
import { expiredLeases, selectReady, unblockable, type SelectOptions } from "../src/scheduler/select.js";
import { NOW, spec, task } from "./helpers.js";

describe("graph", () => {
  const a = spec("A-01");
  const b = spec("A-02", { depends_on: ["A-01"] });
  const c = spec("A-03", { depends_on: ["A-02"], wave: 1 });
  const d = spec("B-01", { depends_on: ["A-01"] });

  it("finds no cycle in a DAG and ignores unknown deps", () => {
    expect(findCycle([a, b, c, d, spec("X-01", { depends_on: ["NOPE-1"] })])).toBeUndefined();
  });

  it("reports a cycle with the path", () => {
    const x = spec("X-01", { depends_on: ["X-02"] });
    const y = spec("X-02", { depends_on: ["X-03"] });
    const z = spec("X-03", { depends_on: ["X-01"] });
    const cycle = findCycle([x, y, z])!;
    expect(cycle[0]).toBe(cycle[cycle.length - 1]);
    expect(new Set(cycle)).toEqual(new Set(["X-01", "X-02", "X-03"]));
  });

  it("detects a self-dependency as a cycle", () => {
    expect(findCycle([spec("S-01", { depends_on: ["S-01"] })])).toEqual(["S-01", "S-01"]);
  });

  it("orders topologically, breaking ties by wave then id", () => {
    expect(topoOrder([c, d, b, a])).toEqual(["A-01", "A-02", "B-01", "A-03"]);
  });

  it("computes transitive dependents and ordering", () => {
    expect(dependentsOf([a, b, c, d], "A-01")).toEqual(["A-02", "A-03", "B-01"]);
    expect(ordered([a, b, c, d], "A-03", "A-01")).toBe(true);
    expect(ordered([a, b, c, d], "A-02", "B-01")).toBe(false);
  });
});

describe("paths", () => {
  it("extracts the literal prefix", () => {
    expect(literalPrefix("services/exams/**")).toBe("services/exams/");
    expect(literalPrefix("package.json")).toBe("package.json");
  });

  it.each([
    ["services/exams/**", "services/exams/src/a.ts", true],
    ["services/exams/**", "services/exams-admin/**", false],
    ["services/exams/**", "services/**", true],
    ["package.json", "package.json", true],
    ["package.json", "packages/x/**", false],
    ["modules/profile/src/data*.ts", "modules/profile/src/api.ts", false],
    ["modules/profile/src/data*.ts", "modules/profile/src/data.ts", true],
    ["packages/contracts/src/events/**", "packages/contracts/src/api/**", false],
    ["packages/contracts", "packages/contracts/**", true],
    ["supabase/migrations/*_profile_*.sql", "supabase/migrations/*_exams_*.sql", false],
    ["supabase/migrations/*_profile_*.sql", "supabase/migrations/*_profile_*.sql", true],
    ["supabase/migrations/*_profile_*.sql", "supabase/migrations/**", true],
    ["supabase/migrations/*_profile_*.sql", "supabase/migrations/20270101000000_profile_init.sql", true],
    ["supabase/migrations/*_profile_*.sql", "supabase/migrations/20270101000000_exams_init.sql", false],
    ["supabase/migrations/*.sql", "supabase/migrations/*_exams_*.sql", true],
    ["supabase/migrations/*.sql", "supabase/config.toml", false],
    ["apps/*/vercel.json", "apps/web/vercel.json", true],
    ["src/a*.ts", "src/b*.ts", false],
    ["src/*.ts", "src/*.sql", false],
  ])("%s vs %s -> %s", (x, y, want) => {
    expect(patternsOverlap(x, y)).toBe(want);
    expect(patternsOverlap(y, x)).toBe(want);
  });

  it("compares sets", () => {
    expect(pathSetsOverlap(["a/**", "b/x.ts"], ["c/**", "b/x.ts"])).toBe(true);
    expect(pathSetsOverlap(["a/**"], ["c/**"])).toBe(false);
  });
});

describe("select", () => {
  const opts: SelectOptions = { limit: 3, maxConcurrent: 3, budgetRemainingUsd: 100, reservePerTaskUsd: 8 };

  it("unblocks only tasks whose deps are all DONE", () => {
    const a = spec("A-01"), b = spec("A-02", { depends_on: ["A-01"] }), c = spec("A-03", { depends_on: ["A-01", "A-02"] });
    expect(unblockable([task(a, "DONE"), task(b, "BLOCKED"), task(c, "BLOCKED")])).toEqual(["A-02"]);
    expect(unblockable([task(a, "IN_REVIEW"), task(b, "BLOCKED")])).toEqual([]);
  });

  it("finds expired leases", () => {
    const tasks = [
      task(spec("A-01"), "IN_PROGRESS", { leaseUntil: "2026-12-02T09:00:00Z" }),
      task(spec("A-02"), "IN_PROGRESS", { leaseUntil: "2026-12-02T11:00:00Z" }),
      task(spec("A-03"), "READY", { leaseUntil: "2026-12-02T09:00:00Z" }),
    ];
    expect(expiredLeases(tasks, NOW)).toEqual(["A-01"]);
  });

  it("prefers lower wave, then more dependents, then id", () => {
    const tasks = [
      task(spec("Z-01", { wave: 1 }), "READY"),
      task(spec("B-01"), "READY"),
      task(spec("C-01"), "READY"),
      task(spec("D-01", { depends_on: ["C-01"] }), "BLOCKED"),
      task(spec("D-02", { depends_on: ["C-01"] }), "BLOCKED"),
    ];
    expect(selectReady(tasks, { ...opts, limit: 2 })).toEqual(["C-01", "B-01"]);
  });

  it("never picks a READY task whose deps are not DONE", () => {
    const tasks = [task(spec("A-01"), "IN_REVIEW"), task(spec("A-02", { depends_on: ["A-01"] }), "READY")];
    expect(selectReady(tasks, opts)).toEqual([]);
  });

  it("skips tasks overlapping running, in-review or already picked tasks", () => {
    const tasks = [
      task(spec("R-01", { owns_paths: ["services/a/**"] }), "IN_PROGRESS"),
      task(spec("V-01", { owns_paths: ["services/b/**"] }), "IN_REVIEW"),
      task(spec("A-01", { owns_paths: ["services/a/src/x.ts"] }), "READY"),
      task(spec("B-01", { owns_paths: ["services/b/test/**"] }), "READY"),
      task(spec("C-01", { owns_paths: ["services/c/**"] }), "READY"),
      task(spec("C-02", { owns_paths: ["services/c/lib/**"] }), "READY"),
    ];
    expect(selectReady(tasks, opts)).toEqual(["C-01"]);
  });

  it("respects concurrency slots and budget reserve", () => {
    const ready = ["A-01", "B-01", "C-01", "D-01"].map((id) => task(spec(id), "READY"));
    expect(selectReady([task(spec("R-01"), "IN_PROGRESS"), ...ready], opts)).toHaveLength(2);
    expect(selectReady(ready, { ...opts, budgetRemainingUsd: 17 })).toEqual(["A-01", "B-01"]);
    expect(selectReady(ready, { ...opts, budgetRemainingUsd: 7 })).toEqual([]);
  });

  it("filters by wave", () => {
    const tasks = [task(spec("A-01"), "READY"), task(spec("B-01", { wave: 2 }), "READY")];
    expect(selectReady(tasks, { ...opts, waves: [2] })).toEqual(["B-01"]);
  });
});
