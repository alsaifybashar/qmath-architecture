import { setTimeout as sleep } from "node:timers/promises";
import { loadBacklog } from "../backlog/load.js";
import { validateBacklog } from "../backlog/validate.js";
import { conflictingAgentPrs, fixLockfileConflict } from "../github/lockfile.js";
import { ghCli, syncFromGitHub, type Gh } from "../github/sync.js";
import { seed } from "../loop/core.js";
import type { TaskStore } from "../store/store.js";
import type { Task } from "../types.js";
import { runLocal } from "./run-local.js";

export interface AutoOptions {
  repoRoot: string;
  store: TaskStore;
  /** Waves to seed on every pass, besides the tasks already in the store. */
  waves?: number[];
  /** Max agent attempts in this run. */
  maxAttempts: number;
  pollMinutes: number;
  /** Stop after this long with no merge, close or attempt. */
  idleHours: number;
  /** One pass, no waiting. */
  once: boolean;
  maxAgentCostUsd: number;
  gh?: Gh;
}

export type Step = { kind: "run" } | { kind: "wait"; reason: string } | { kind: "stop"; reason: string };

/** What the autopilot does next, given the board. Merging is always left to a human. */
export function nextStep(tasks: Task[], paused: boolean, lastRunStarted?: boolean): Step {
  if (paused) return { kind: "stop", reason: "the factory is paused (operator or budget); `factory resume` to continue" };
  const n = (s: string) => tasks.filter((t) => t.state.status === s).length;
  const waiting = n("IN_REVIEW") + n("IN_PROGRESS");
  if (n("READY") && lastRunStarted !== false) return { kind: "run" };
  if (waiting) return { kind: "wait", reason: `${n("IN_REVIEW")} PR(s) wait for a human merge` };
  if (n("READY")) return { kind: "stop", reason: "READY tasks cannot start (budget reserve or path locks); see `factory status`" };
  const failed = n("FAILED");
  return { kind: "stop", reason: failed ? `nothing to run; ${failed} FAILED task(s) need \`factory requeue\`` : "nothing to run; every seeded task is DONE or BLOCKED" };
}

function seedFromBacklog(o: AutoOptions, known: Set<string>, log: (m: string) => void) {
  const { tasks } = loadBacklog(`${o.repoRoot}/backlog`);
  const r = validateBacklog(tasks, o.repoRoot);
  if (r.errors.length) {
    log(`[auto] backlog is invalid (${r.errors.length} error(s)); not seeding. Run \`factory validate\`.`);
    return undefined;
  }
  return tasks.filter((t) => known.has(t.id) || o.waves?.includes(t.wave));
}

/**
 * The local autopilot: sync merges from GitHub, seed, repair lockfile-only conflicts, run the next
 * task, and wait for humans to merge when nothing can run. It never merges a PR.
 */
export async function auto(o: AutoOptions, log: (m: string) => void = console.log) {
  const gh = o.gh ?? ghCli(o.repoRoot);
  let attempts = 0;
  let lastProgress = Date.now();
  const repaired = new Set<string>();

  for (;;) {
    const sync = await syncFromGitHub(o.store, gh, log);
    if (sync.actions.length) lastProgress = Date.now();

    const specs = seedFromBacklog(o, new Set((await o.store.list()).map((t) => t.spec.id)), log);
    if (specs) {
      const r = await seed(o.store, specs);
      if (r.created) log(`[auto] seeded ${r.created} new task(s)`);
    }

    for (const pr of conflictingAgentPrs(gh)) {
      // One repair per branch per run; a branch that conflicts again needs a human look.
      if (repaired.has(pr.headRefName)) continue;
      repaired.add(pr.headRefName);
      const r = await fixLockfileConflict(o.repoRoot, pr.headRefName, process.env.FACTORY_BASE_BRANCH ?? "main", log);
      if (r.kind === "manual") log(`[auto] PR #${pr.number} (${pr.headRefName}) conflicts and needs a human: ${r.reason}`);
    }

    let started: boolean | undefined;
    let step = nextStep(await o.store.list(), await o.store.isPaused());
    if (step.kind === "run" && attempts < o.maxAttempts) {
      const r = await runLocal({ repoRoot: o.repoRoot, store: o.store, max: 1, openPr: true, maxAgentCostUsd: o.maxAgentCostUsd });
      attempts += r.ran;
      started = r.ran > 0;
      if (r.ran) lastProgress = Date.now();
      if (r.environmentError) return log(`[auto] stopping on an environment error; fix it and run again`);
      step = nextStep(await o.store.list(), await o.store.isPaused(), started);
      if (step.kind === "run") continue;
    }
    if (attempts >= o.maxAttempts) return log(`[auto] stopping: ran ${attempts} attempt(s), the --max for this run`);
    if (step.kind === "stop") return log(`[auto] stopping: ${step.reason}`);
    if (o.once) return log(`[auto] ${step.kind === "wait" ? step.reason : "done"}; --once, so not waiting`);
    if (Date.now() - lastProgress > o.idleHours * 3600_000) return log(`[auto] stopping: no progress for ${o.idleHours} h`);
    if (step.kind === "wait") log(`[auto] ${step.reason}; checking again in ${o.pollMinutes} min`);
    await sleep(o.pollMinutes * 60_000);
  }
}
