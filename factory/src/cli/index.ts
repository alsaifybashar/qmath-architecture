/**
 * factory <command> [options]
 *
 *   validate                     Load + validate the backlog (schema, deps, cycles, paths, SRS coverage)
 *   graph [--out file]           Write the dependency graph as Mermaid (default backlog/graph.mmd)
 *   seed [--wave n,...]          Insert/update task specs in the store (never resets state)
 *   status [--all]               Task counts by status, spend, and the non-DONE tasks
 *   requeue <id> [--feedback t]  FAILED -> READY with attempts reset
 *   feedback <id> --feedback t   Replace the feedback the next attempt sees (READY, FAILED or BLOCKED)
 *   merged <id> | closed <id>    Record a human merge / close of a task's PR (normally the webhook does this)
 *   pause [--reason t] | resume  Stop or restart task selection
 *   run-local [--task id] [--max n] [--pr]
 *                                Run the loop in-process, one task at a time, in a scratch clone
 *   sync                         Record merged / closed agent PRs from GitHub (never merges anything)
 *   auto [--wave n,...] [--max n] [--poll min] [--idle-hours h] [--once]
 *                                Autopilot: sync, seed, repair lockfile-only conflicts, run the next
 *                                task with --pr, and wait for human merges; stops on budget, pause,
 *                                FAILED-only boards or --max attempts
 *
 * The development loop (ADR-0056, skill factory-drive). State comes from GitHub, not from the store:
 *   next [--lanes n] [--running id,...]   JSON: tasks to start, PRs in review, blocked tasks, answers
 *   prompt <id>                           The full brief for the agent that builds the task
 *   check <id> --dir <worktree>           Scope check, acceptance commands and secret scan on the task branch
 *
 * Store: --store file:<path> (default file:.factory-state/state.json).
 */
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadBacklog, BacklogError } from "../backlog/load.js";
import { validateBacklog } from "../backlog/validate.js";
import { applyEvent, monthKey, type TaskStore } from "../store/store.js";
import { FileTaskStore } from "../store/file.js";
import { seed } from "../loop/core.js";
import type { TaskStatus } from "../types.js";
import { mermaid } from "./graph.js";
import { runLocal } from "./run-local.js";
import { auto } from "./auto.js";
import { checkBranch } from "./check.js";
import { planNext, readGitHub } from "./next.js";
import { git } from "../worker/exec.js";
import { rolePrompt, taskPrompt } from "../worker/prompt.js";
import { ghCli, syncFromGitHub } from "../github/sync.js";

export const REPO_ROOT = resolve(import.meta.dirname, "../../..");

// Local secrets (ANTHROPIC_API_KEY, FACTORY_PROVIDER, ...) can live in factory/.env, which is gitignored.
// Variables already set in the environment win.
const ENV_FILE = join(REPO_ROOT, "factory", ".env");
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

function openStore(spec: string): TaskStore {
  const [kind, ...rest] = spec.split(":");
  const arg = rest.join(":");
  if (kind === "file") return new FileTaskStore(resolve(REPO_ROOT, arg || ".factory-state/state.json"));
  throw new Error(`--store must be file:<path>, got ${spec}`);
}

function load() {
  try {
    return loadBacklog(join(REPO_ROOT, "backlog"));
  } catch (e) {
    if (e instanceof BacklogError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
}

const ORDER: TaskStatus[] = ["IN_PROGRESS", "IN_REVIEW", "READY", "FAILED", "BLOCKED", "SPLIT", "DONE"];

async function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      store: { type: "string", default: process.env.FACTORY_STORE ?? "file:.factory-state/state.json" },
      wave: { type: "string" },
      out: { type: "string" },
      all: { type: "boolean", default: false },
      feedback: { type: "string" },
      reason: { type: "string" },
      task: { type: "string" },
      max: { type: "string" },
      pr: { type: "boolean", default: false },
      "max-cost": { type: "string" },
      poll: { type: "string" },
      "idle-hours": { type: "string" },
      lanes: { type: "string", default: "3" },
      running: { type: "string", default: "" },
      dir: { type: "string" },
      once: { type: "boolean", default: false },
    },
  });
  const [cmd, id] = positionals;

  const specOf = (taskId: string | undefined) => {
    const spec = load().tasks.find((t) => t.id === taskId);
    if (!spec) throw new Error(`${cmd} needs a task id from the backlog`);
    return spec;
  };

  switch (cmd) {
    case "next": {
      const lanes = Number(values.lanes);
      if (!Number.isInteger(lanes) || lanes < 1) throw new Error("--lanes must be a whole number above 0");
      const { tasks: specs } = load();
      if (validateBacklog(specs, REPO_ROOT).errors.length) throw new Error("backlog is invalid; run `factory validate`");
      const running = values.running!.split(",").filter(Boolean);
      const unknown = running.filter((r) => !specs.some((s) => s.id === r));
      if (unknown.length) throw new Error(`--running names unknown tasks: ${unknown.join(", ")}`);
      git(REPO_ROOT, "fetch", "-q", "origin", "main");
      const migrations = git(REPO_ROOT, "ls-tree", "--name-only", "origin/main", "supabase/migrations/").split("\n");
      console.log(JSON.stringify(planNext({ specs, lanes, running, migrations, ...readGitHub(ghCli(REPO_ROOT)) }), null, 2));
      return;
    }
    case "prompt": {
      const spec = specOf(id);
      console.log(`${rolePrompt(join(REPO_ROOT, "factory"), spec.role)}\n\n${taskPrompt(REPO_ROOT, spec, { attempt: 1 })}`);
      return;
    }
    case "check": {
      if (!values.dir) throw new Error("check needs --dir <worktree>");
      if (!(await checkBranch(specOf(id), resolve(values.dir)))) process.exit(1);
      return;
    }
    case "validate": {
      const { tasks } = load();
      const r = validateBacklog(tasks, REPO_ROOT);
      for (const w of r.warnings) console.log(`warning: ${w}`);
      for (const e of r.errors) console.log(`error: ${e}`);
      const waves = [...new Set(tasks.map((t) => t.wave))].sort().map((w) => `wave ${w}: ${tasks.filter((t) => t.wave === w).length}`);
      console.log(`${tasks.length} tasks (${waves.join(", ")}); SRS covered ${r.srsCoverage.covered.length}, missing ${r.srsCoverage.missing.length}`);
      console.log(r.errors.length ? `INVALID: ${r.errors.length} error(s)` : "OK");
      process.exit(r.errors.length ? 1 : 0);
    }
    case "graph": {
      const out = resolve(REPO_ROOT, values.out ?? "backlog/graph.mmd");
      writeFileSync(out, mermaid(load().tasks));
      console.log(`wrote ${out}`);
      return;
    }
    case "seed": {
      const { tasks } = load();
      const r = validateBacklog(tasks, REPO_ROOT);
      if (r.errors.length) throw new Error(`backlog is invalid; run \`factory validate\``);
      const waves = values.wave?.split(",").map(Number);
      const picked = waves ? tasks.filter((t) => waves.includes(t.wave)) : tasks;
      // Dependencies outside the seeded set would leave tasks BLOCKED forever.
      const ids = new Set(picked.map((t) => t.id));
      const dangling = picked.flatMap((t) => t.depends_on.filter((d) => !ids.has(d)).map((d) => `${t.id} -> ${d}`));
      const store = openStore(values.store!);
      const known = new Set((await store.list()).map((t) => t.spec.id));
      const missing = dangling.filter((x) => !known.has(x.split(" -> ")[1]!));
      if (missing.length) console.log(`note: ${missing.length} dependency(ies) are not seeded yet, e.g. ${missing.slice(0, 3).join(", ")}`);
      console.log(await seed(store, picked));
      return;
    }
    case "status": {
      const store = openStore(values.store!);
      const tasks = await store.list();
      const counts = ORDER.map((s) => `${s} ${tasks.filter((t) => t.state.status === s).length}`).join(" · ");
      console.log(`${tasks.length} tasks: ${counts}`);
      console.log(`spend ${monthKey()}: $${(await store.getSpend(monthKey())).toFixed(2)}${(await store.isPaused()) ? " · PAUSED" : ""}`);
      const shown = tasks
        .filter((t) => values.all || !["DONE", "BLOCKED"].includes(t.state.status))
        .sort((a, b) => ORDER.indexOf(a.state.status) - ORDER.indexOf(b.state.status) || a.spec.id.localeCompare(b.spec.id));
      for (const t of shown) {
        const s = t.state;
        console.log(
          `${s.status.padEnd(11)} ${t.spec.id.padEnd(8)} a${s.attempt}/${t.spec.max_attempts} $${s.costUsd.toFixed(2).padStart(6)}  ${t.spec.title.slice(0, 70)}${s.prUrl ? `  ${s.prUrl}` : ""}`,
        );
      }
      return;
    }
    case "requeue":
    case "merged":
    case "closed": {
      if (!id) throw new Error(`${cmd} needs a task id`);
      const ev =
        cmd === "requeue" ? { type: "requeue" as const, feedback: values.feedback }
        : cmd === "merged" ? { type: "pr_merged" as const }
        : { type: "pr_closed" as const, feedback: values.feedback };
      const s = await applyEvent(openStore(values.store!), id, ev);
      console.log(`${id} -> ${s.status}`);
      return;
    }
    case "feedback": {
      if (!id || !values.feedback) throw new Error("feedback needs a task id and --feedback");
      const s = await applyEvent(openStore(values.store!), id, { type: "set_feedback", feedback: values.feedback });
      console.log(`${id}: feedback replaced (${s.status}, attempt ${s.attempt})`);
      return;
    }
    case "pause":
    case "resume": {
      await openStore(values.store!).setPaused(cmd === "pause", values.reason ?? "paused by operator");
      console.log(cmd === "pause" ? "paused" : "resumed");
      return;
    }
    case "run-local": {
      await runLocal({
        repoRoot: REPO_ROOT,
        store: openStore(values.store!),
        taskId: values.task,
        max: Number(values.max ?? "1"),
        openPr: values.pr!,
        maxAgentCostUsd: Number(values["max-cost"] ?? process.env.FACTORY_MAX_AGENT_COST_USD ?? "12"),
      });
      return;
    }
    case "sync": {
      const r = await syncFromGitHub(openStore(values.store!), ghCli(REPO_ROOT));
      console.log(`${r.actions.length} change(s) recorded; ${r.open.length} agent PR(s) open`);
      return;
    }
    case "auto": {
      await auto({
        repoRoot: REPO_ROOT,
        store: openStore(values.store!),
        waves: values.wave?.split(",").map(Number),
        maxAttempts: Number(values.max ?? "10"),
        pollMinutes: Number(values.poll ?? "10"),
        idleHours: Number(values["idle-hours"] ?? "24"),
        once: values.once!,
        maxAgentCostUsd: Number(values["max-cost"] ?? process.env.FACTORY_MAX_AGENT_COST_USD ?? "12"),
      });
      return;
    }
    default:
      console.log((await import("node:fs")).readFileSync(new URL(import.meta.url), "utf8").split("*/")[0]!.replace(/^\/\*\*?|^ \* ?/gm, ""));
      process.exit(cmd ? 1 : 0);
  }
}

main(process.argv.slice(2)).catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
