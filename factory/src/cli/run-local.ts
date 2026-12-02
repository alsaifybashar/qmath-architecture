import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_LOOP_CONFIG, finalizeAttempt, planIteration, recordOutcome } from "../loop/core.js";
import { ENVIRONMENTAL } from "../worker/agent.js";
import { checkProviderCredentials } from "../models.js";
import { applyEvent, type TaskStore } from "../store/store.js";
import { runAttempt } from "../worker/attempt.js";
import { git } from "../worker/exec.js";
import { branchFor, prBody } from "../github/client.js";
import type { Task, TaskSpec } from "../types.js";

export interface RunLocalOptions {
  repoRoot: string;
  store: TaskStore;
  /** Run this task (must be READY with all deps DONE); otherwise let the scheduler pick. */
  taskId?: string;
  /** Max attempts to run before stopping. */
  max: number;
  /** Push the branch and open a PR with the `gh` CLI. Without it, the branch stays in the scratch clone. */
  openPr: boolean;
  maxAgentCostUsd: number;
  base?: string;
}

/**
 * The same loop as Step Functions, in-process: one attempt at a time, in a fresh clone under
 * .factory-state/work/. Uses the developer's own AWS credentials (Bedrock) and `gh` login (PRs).
 */
export interface RunLocalResult {
  ran: number;
  /** Set when the loop stopped because of the environment (credentials, model access, quota). */
  environmentError?: string;
}

export async function runLocal(o: RunLocalOptions): Promise<RunLocalResult> {
  checkProviderCredentials();
  const base = o.base ?? process.env.FACTORY_BASE_BRANCH ?? "main";
  const origin = git(o.repoRoot, "remote", "get-url", "origin");
  const owner = `local-${process.pid}`;
  if (!(await o.store.acquireLock(owner, 3 * 3600))) throw new Error("another loop holds the lock; try again later");

  const result: RunLocalResult = { ran: 0 };
  try {
    for (let i = 0; i < o.max; i++) {
      const task = await pick(o, i === 0 ? o.taskId : undefined);
      if (!task) break;
      const { spec } = task;
      const dir = join(o.repoRoot, ".factory-state", "work", spec.id);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      git(dir, "clone", "--no-tags", "--branch", base, origin, ".");
      console.log(`[run-local] ${spec.id} attempt ${task.state.attempt} in ${dir}`);

      const push = () => git(dir, "push", "--force", "origin", `HEAD:refs/heads/${branchFor(spec.id)}`);
      let outcome;
      try {
        outcome = await runAttempt(task, {
          repoDir: dir,
          factoryDir: join(o.repoRoot, "factory"),
          base,
          maxAgentCostUsd: o.maxAgentCostUsd,
          log: (m) => console.log(m),
          pushBranch: async () => {
            if (o.openPr) push();
          },
          publish: async (s, summary) => {
            if (!o.openPr) {
              console.log(`[run-local] ${s.id} passed gates and review; branch ${branchFor(s.id)} is in ${dir} (no --pr, not pushed)`);
              return {};
            }
            push();
            return openPr(dir, base, s, prBody(s, task.state, summary.review, summary.gates, summary.notes));
          },
        });
      } catch (e) {
        // Same as the Step Functions Finalize step: never leave a task IN_PROGRESS after a crash.
        await finalizeAttempt(o.store, spec.id, task.state.attempt, `CRASHED (${e instanceof Error ? e.message : e})`);
        throw e;
      }

      const after = await recordOutcome(o.store, outcome);
      result.ran++;
      console.log(`[run-local] ${spec.id} -> ${outcome.kind}; now ${after.state.status}; cost $${outcome.usage.costUsd}`);
      if (outcome.feedback && outcome.kind !== "pr_opened") console.log(`[run-local] feedback:\n${outcome.feedback}`);
      if (outcome.kind === "agent_error" && ENVIRONMENTAL.test(outcome.feedback ?? "")) {
        console.log("[run-local] stopping: this is an environment problem (credentials, model access or quota), not the task. Fix it, then `factory requeue` the task if it FAILED.");
        result.environmentError = outcome.feedback;
        break;
      }
    }
  } finally {
    await o.store.releaseLock(owner);
  }
  return result;
}

async function pick(o: RunLocalOptions, taskId?: string): Promise<Task | undefined> {
  const cfg = { ...DEFAULT_LOOP_CONFIG, batchSize: 1, maxConcurrent: 1 };
  if (!taskId) {
    const plan = await planIteration(o.store, cfg);
    if (plan.paused) console.log(`[run-local] paused: ${plan.reason}`);
    if (!plan.started[0]) {
      if (!plan.paused) console.log("[run-local] no READY task can start (check `factory status`)");
      return undefined;
    }
    return o.store.get(plan.started[0]);
  }
  // Run bookkeeping first so a task whose deps just merged is READY.
  await planIteration(o.store, { ...cfg, batchSize: 0 });
  const t = await o.store.get(taskId);
  if (!t) throw new Error(`unknown task ${taskId}; did you run \`factory seed\`?`);
  if (t.state.status !== "READY") throw new Error(`${taskId} is ${t.state.status}, not READY`);
  const leaseUntil = new Date(Date.now() + cfg.leaseMinutes * 60_000).toISOString();
  await applyEvent(o.store, taskId, { type: "start", leaseUntil });
  return o.store.get(taskId);
}

function openPr(dir: string, base: string, spec: TaskSpec, body: string): { prNumber?: number; prUrl?: string } {
  const gh = (...args: string[]) => execFileSync("gh", args, { cwd: dir, encoding: "utf8" }).trim();
  const head = branchFor(spec.id);
  const title = `${spec.id}: ${spec.title}`;
  const existing = gh("pr", "list", "--head", head, "--state", "open", "--json", "number,url", "--jq", ".[0] // empty");
  if (existing) {
    const pr = JSON.parse(existing) as { number: number; url: string };
    gh("pr", "edit", String(pr.number), "--title", title, "--body", body);
    return { prNumber: pr.number, prUrl: pr.url };
  }
  const url = gh("pr", "create", "--base", base, "--head", head, "--title", title, "--body", body);
  return { prNumber: Number(url.split("/").pop()), prUrl: url };
}
