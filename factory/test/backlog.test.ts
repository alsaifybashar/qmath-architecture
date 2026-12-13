import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBacklog } from "../src/backlog/load.js";
import { validateBacklog } from "../src/backlog/validate.js";
import { extractSection } from "../src/backlog/docs.js";
import { checkScope } from "../src/worker/gates.js";
import { taskPrompt } from "../src/worker/prompt.js";
import { spec } from "./helpers.js";

const ROOT = resolve(import.meta.dirname, "../..");

describe("the real backlog", () => {
  const backlog = loadBacklog(join(ROOT, "backlog"));

  it("loads, expands modules and resolves symbolic deps", () => {
    expect(backlog.tasks.length).toBeGreaterThan(100);
    expect(backlog.tasks.every((t) => t.depends_on.every((d) => !d.includes(":")))).toBe(true);
    expect(backlog.refs.size).toBeGreaterThan(0);
  });

  it("validates with no errors and covers every SRS id", () => {
    const r = validateBacklog(backlog.tasks, ROOT);
    expect(r.errors).toEqual([]);
    expect(r.srsCoverage.missing).toEqual([]);
  });

  it("has no unordered path overlaps", () => {
    expect(validateBacklog(backlog.tasks, ROOT).warnings).toEqual([]);
  });

  it("puts admin routes in the admin app and gates events on the compat checker", () => {
    const byId = (id: string) => backlog.tasks.find((t) => t.id === id)!;
    const adminApi = byId(backlog.refs.get("ADM:api")!);
    expect(adminApi.owns_paths).toContain("apps/admin/app/api/admin/**");
    expect(adminApi.owns_paths.some((p) => p.startsWith("apps/web/"))).toBe(false);
    for (const [ref, id] of backlog.refs) if (ref.endsWith(":events")) expect(byId(id).depends_on).toContain("CON-03");
  });

  it("lets workers and admin ports own their route folders", () => {
    const byRef = (ref: string) => backlog.tasks.find((t) => t.id === backlog.refs.get(ref))!;
    const webhook = byRef("BIL:worker:stripe-webhook");
    expect(webhook.owns_paths).toContain("apps/web/app/api/billing/v1/webhooks/stripe/**");
    expect(webhook.acceptance).toContain("pnpm turbo run typecheck --filter=@qmath/web");
    expect(byRef("BIL:worker:reconcile").owns_paths).toContain("apps/web/app/api/internal/jobs/stripe-reconcile/**");
    expect(byRef("TUT:admin-port").owns_paths).toContain("apps/admin/app/api/admin/v1/ai/**");
    expect(byRef("EXM:worker:grader-symbolic").owns_paths).toEqual(["services/grader/**"]);
  });

  it("creates the e2e package before any task gates on it", () => {
    const usesE2e = backlog.tasks.filter((t) => t.acceptance.some((a) => a.includes("@qmath/e2e")));
    const owner = backlog.tasks.find((t) => t.owns_paths.includes("tests/e2e/package.json"))!;
    for (const t of usesE2e) expect(t.id === owner.id || t.depends_on.includes(owner.id)).toBe(true);
  });

  it("has wave-0 tasks that start without dependencies", () => {
    expect(backlog.tasks.filter((t) => t.wave === 0 && t.depends_on.length === 0).map((t) => t.id)).toContain("MONO-01");
  });

  it("builds a prompt with the cited documentation", () => {
    const mono = backlog.tasks.find((t) => t.id === "MONO-01")!;
    const p = taskPrompt(ROOT, mono, { attempt: 1 });
    expect(p).toContain("MONO-01");
    expect(p).toContain('<doc ref="docs/architecture/adr/ADR-0043-managed-platform-vercel-supabase.md">');
    expect(p).not.toContain("could not be read");
  });
});

describe("validator", () => {
  it("reports unknown deps, later-wave deps, missing inputs and cycles", () => {
    const r = validateBacklog(
      [
        spec("A-01", { depends_on: ["NOPE-01"] }),
        spec("A-02", { depends_on: ["A-03"] }),
        spec("A-03", { wave: 1, depends_on: ["A-02"], inputs: ["docs/missing.md#1"] }),
      ],
      "/nonexistent",
    );
    expect(r.errors.join("\n")).toMatch(/unknown task NOPE-01/);
    expect(r.errors.join("\n")).toMatch(/later wave/);
    expect(r.errors.join("\n")).toMatch(/docs\/missing.md does not exist/);
    expect(r.errors.join("\n")).toMatch(/dependency cycle/);
  });

  it("warns about unordered overlapping paths in one wave", () => {
    const r = validateBacklog([spec("A-01", { owns_paths: ["x/**"] }), spec("B-01", { owns_paths: ["x/y.ts"] })], "/nonexistent");
    expect(r.warnings).toHaveLength(1);
  });
});

describe("docs", () => {
  const md = ["# Title", "## 4. Data", "intro", "### 4.4 Items", "items body", "### 4.5 Flags", "flags", "## 5. Modules", "mods"].join("\n");

  it("extracts a numbered section up to the next sibling heading", () => {
    expect(extractSection(md, "4.4")).toBe("### 4.4 Items\nitems body");
    expect(extractSection(md, "4")).toBe(["## 4. Data", "intro", "### 4.4 Items", "items body", "### 4.5 Flags", "flags"].join("\n"));
    expect(extractSection(md, "9")).toBeUndefined();
  });

  it("does not match 4.4 against 4.45", () => {
    expect(extractSection("### 4.45 Other\nx\n### 4.4 Real\ny", "4.4")).toBe("### 4.4 Real\ny");
  });
});

describe("scope check", () => {
  const s = spec("A-01", { owns_paths: ["services/a/**", "package.json"] });

  it("allows owned paths and always-allowed files", () => {
    expect(checkScope(s, ["services/a/src/x.ts", "package.json", "pnpm-lock.yaml", ".factory/notes.md"]).ok).toBe(true);
  });

  it("flags out-of-scope and forbidden files separately", () => {
    const r = checkScope(s, ["services/b/x.ts", "factory/src/x.ts", "docs/architecture/adr/ADR-0001-x.md", "SRS.md"]);
    expect(r.ok).toBe(false);
    expect(r.outOfScope).toEqual(["services/b/x.ts"]);
    expect(r.forbidden).toHaveLength(3);
  });

  it("forbids factory paths even when a task claims them", () => {
    const r = checkScope(spec("A-01", { owns_paths: ["factory/**"] }), ["factory/src/x.ts"]);
    expect(r.forbidden).toEqual(["factory/src/x.ts"]);
  });

  it("forbids the Claude Code project settings, hooks and skills", () => {
    const r = checkScope(spec("A-01", { owns_paths: ["**"] }), [".claude/settings.json", ".claude/hooks/protect-paths.sh"]);
    expect(r.forbidden).toEqual([".claude/settings.json", ".claude/hooks/protect-paths.sh"]);
  });
});

describe("agent prompts", () => {
  it("exist for every role the backlog uses", async () => {
    const { rolePrompt } = await import("../src/worker/prompt.js");
    const { existsSync } = await import("node:fs");
    const roles = new Set(loadBacklog(join(ROOT, "backlog")).tasks.map((t) => t.role));
    for (const r of roles) {
      expect(existsSync(join(ROOT, "factory/agents", `${r}.md`)), `factory/agents/${r}.md`).toBe(true);
      expect(rolePrompt(join(ROOT, "factory"), r)).toContain("Binding architecture rules");
    }
  });
});

describe("local excludes", () => {
  it("keeps build output out of the task commit", async () => {
    const { execFileSync } = await import("node:child_process");
    const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { writeLocalExcludes } = await import("../src/worker/attempt.js");
    const dir = mkdtempSync(join(tmpdir(), "excl-"));
    const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });
    git("init", "-q");
    writeLocalExcludes(dir);
    writeLocalExcludes(dir); // idempotent
    mkdirSync(join(dir, "packages/x/.turbo"), { recursive: true });
    mkdirSync(join(dir, ".turbo/cache"), { recursive: true });
    writeFileSync(join(dir, "packages/x/.turbo/turbo-test.log"), "log");
    writeFileSync(join(dir, ".turbo/cache/a.tar.zst"), "x");
    writeFileSync(join(dir, "turbo.json"), "{}");
    git("add", "-A");
    expect(git("diff", "--cached", "--name-only").trim()).toBe("turbo.json");
    expect(git("show", ":turbo.json")).toBe("{}");
    const { readFileSync } = await import("node:fs");
    expect(readFileSync(join(dir, ".git/info/exclude"), "utf8").match(/\.turbo\//g)).toHaveLength(1);
  });
});

describe("vacuous gates", () => {
  it("fail when a filter matches no package, even with exit 0", async () => {
    const { checkRanSomething } = await import("../src/worker/gates.js");
    const pnpm = checkRanSomething({ exitCode: 0, tail: 'No projects matched the filters in "/repo"' });
    expect(pnpm.exitCode).toBe(3);
    expect(pnpm.tail).toMatch(/matched no workspace package/);
    expect(checkRanSomething({ exitCode: 0, tail: "x No package found with name '@qmath/infra' in workspace" }).exitCode).toBe(3);
    expect(checkRanSomething({ exitCode: 0, tail: "Tasks: 3 successful, 3 total" }).exitCode).toBe(0);
    expect(checkRanSomething({ exitCode: 1, tail: "No projects matched the filters" }).exitCode).toBe(1);
  });
});

describe("agent notes", () => {
  it("are taken out of the branch and returned for the PR description", async () => {
    const { execFileSync } = await import("node:child_process");
    const { mkdtempSync, mkdirSync, writeFileSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { takeNotes } = await import("../src/worker/attempt.js");
    const { prBody } = await import("../src/github/client.js");
    const dir = mkdtempSync(join(tmpdir(), "notes-"));
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8" });
    git("init", "-q");
    writeFileSync(join(dir, "a.ts"), "x");
    git("add", "-A"); git("commit", "-q", "-m", "base");
    const base = git("rev-parse", "HEAD").trim();
    mkdirSync(join(dir, ".factory"));
    writeFileSync(join(dir, ".factory/notes.md"), "# A-01 notes\n\n- docs disagree about X\n");
    writeFileSync(join(dir, "b.ts"), "y");
    git("add", "-A"); git("commit", "-q", "-m", "work");
    const notes = takeNotes(dir, { id: "A-01" });
    expect(notes).toContain("docs disagree about X");
    expect(existsSync(join(dir, ".factory/notes.md"))).toBe(false);
    expect(git("diff", "--name-only", `${base}...HEAD`).trim()).toBe("b.ts");
    expect(takeNotes(dir, { id: "A-01" })).toBeUndefined();
    const body = prBody(spec("A-01"), { id: "A-01", status: "IN_PROGRESS", attempt: 1, costUsd: 0, inputTokens: 0, outputTokens: 0, updatedAt: "", version: 1 }, "ok", "- gates", notes);
    expect(body).toContain("### Agent notes");
    expect(body).toContain("- docs disagree about X");
    expect(body).not.toContain("# A-01 notes");
  });
});

describe("dependency-only package.json changes", () => {
  it("are allowed in a package the task owns paths in, and nothing else is", async () => {
    const { checkScope, onlyAddsDependencies } = await import("../src/worker/gates.js");
    const before = JSON.stringify({ name: "@q/c", scripts: { test: "vitest" }, devDependencies: { vitest: "^5" } });
    const added = JSON.stringify({ name: "@q/c", scripts: { test: "vitest" }, devDependencies: { vitest: "^5", yaml: "^2" } });
    expect(onlyAddsDependencies(before, added)).toBe(true);
    expect(onlyAddsDependencies(before, JSON.stringify({ name: "@q/c", scripts: { test: "x" }, devDependencies: { vitest: "^5" } }))).toBe(false);
    expect(onlyAddsDependencies(before, JSON.stringify({ name: "@q/c", scripts: { test: "vitest" }, devDependencies: { vitest: "^4" } }))).toBe(false);
    expect(onlyAddsDependencies(before, JSON.stringify({ name: "@q/c", scripts: { test: "vitest" }, devDependencies: {} }))).toBe(false);
    expect(onlyAddsDependencies(undefined, added)).toBe(false);

    const s = spec("C-02", { owns_paths: ["packages/contracts/src/api/**"] });
    const files = ["packages/contracts/src/api/a.ts", "packages/contracts/package.json"];
    expect(checkScope(s, files, () => true).ok).toBe(true);
    expect(checkScope(s, files, () => false).outOfScope).toEqual(["packages/contracts/package.json"]);
    expect(checkScope(s, ["packages/other/package.json"], () => true).outOfScope).toEqual(["packages/other/package.json"]);
    expect(checkScope(s, ["package.json"], () => true).outOfScope).toEqual(["package.json"]);
  });
});

describe("gate install", () => {
  it("fails the gates when dependency install fails", async () => {
    const { runGates } = await import("../src/worker/gates.js");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "install-"));
    const g = await runGates(spec("A-01", { acceptance: ["true"] }), dir, { install: "echo ERR_PNPM_IGNORED_BUILDS; exit 1" });
    expect(g.passed).toBe(false);
    expect(g.results[0]!.tail).toMatch(/Dependency install failed/);
    expect((await runGates(spec("A-01", { acceptance: ["true"] }), dir, { install: "true" })).passed).toBe(true);
  });
});

describe("gate secret scan", () => {
  it("fails the gates on a leak after the acceptance commands pass, and is skipped without .gitleaks.toml", async () => {
    const { runGates } = await import("../src/worker/gates.js");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "scan-"));
    const s = spec("A-01", { acceptance: ["true"] });
    const leak = await runGates(s, dir, { install: "true", secretScan: "echo 'leaks found: 1'; exit 1" });
    expect(leak.passed).toBe(false);
    expect(leak.results.at(-1)!.tail).toMatch(/squash your commits/);
    expect((await runGates(s, dir, { install: "true" })).passed).toBe(true);
  });
});
