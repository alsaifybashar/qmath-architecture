import type { AttemptOutcome, Task, TaskSpec } from "../types.js";
import { applyEvent, monthKey, type TaskStore } from "../store/store.js";
import { expiredLeases, selectReady, unblockable } from "../scheduler/select.js";
import { initialState } from "../scheduler/transitions.js";

export interface LoopConfig {
  /** Max tasks started per iteration. */
  batchSize: number;
  /** Max IN_PROGRESS tasks overall. */
  maxConcurrent: number;
  monthlyCapUsd: number;
  reservePerTaskUsd: number;
  /** Worker lease; must exceed the CodeBuild timeout. */
  leaseMinutes: number;
  waves?: number[];
}

export const DEFAULT_LOOP_CONFIG: LoopConfig = {
  batchSize: 3,
  maxConcurrent: 3,
  monthlyCapUsd: 300,
  reservePerTaskUsd: 8,
  leaseMinutes: 150,
};

export interface IterationPlan {
  paused: boolean;
  reason?: string;
  started: string[];
  reclaimed: string[];
  unblocked: string[];
  completedSplits: string[];
  spendUsd: number;
  remainingReady: number;
}

const isSubtaskOf = (child: string, parent: string) => child.length === parent.length + 1 && child.startsWith(parent) && /[a-z]$/.test(child);

/**
 * One loop iteration's bookkeeping + selection. Idempotent; safe to call from the
 * Step Functions "Plan" state or from `factory run-local`.
 */
export async function planIteration(store: TaskStore, cfg: LoopConfig, now = new Date()): Promise<IterationPlan> {
  const spendUsd = await store.getSpend(monthKey(now));
  const base = { started: [], reclaimed: [], unblocked: [], completedSplits: [], spendUsd, remainingReady: 0 };
  if (await store.isPaused()) return { ...base, paused: true, reason: "paused by operator or budget" };

  let tasks = await store.list();

  const reclaimed = expiredLeases(tasks, now);
  for (const id of reclaimed) await applyEvent(store, id, { type: "lease_expired" }, now);

  // A SPLIT parent is DONE once all its subtasks are DONE.
  const status = new Map(tasks.map((t) => [t.spec.id, t.state.status]));
  const completedSplits: string[] = [];
  for (const t of tasks.filter((x) => x.state.status === "SPLIT")) {
    const subs = tasks.filter((x) => isSubtaskOf(x.spec.id, t.spec.id));
    if (subs.length && subs.every((s) => status.get(s.spec.id) === "DONE")) {
      await applyEvent(store, t.spec.id, { type: "pr_merged" }, now);
      completedSplits.push(t.spec.id);
    }
  }

  if (reclaimed.length || completedSplits.length) tasks = await store.list();
  const unblocked = unblockable(tasks);
  for (const id of unblocked) await applyEvent(store, id, { type: "unblock" }, now);
  if (unblocked.length) tasks = await store.list();

  if (spendUsd >= cfg.monthlyCapUsd) {
    await store.setPaused(true, `monthly factory cap USD ${cfg.monthlyCapUsd} reached`);
    return { ...base, reclaimed, unblocked, completedSplits, paused: true, reason: "budget cap reached" };
  }

  const picked = selectReady(tasks, {
    limit: cfg.batchSize,
    maxConcurrent: cfg.maxConcurrent,
    budgetRemainingUsd: cfg.monthlyCapUsd - spendUsd,
    reservePerTaskUsd: cfg.reservePerTaskUsd,
    waves: cfg.waves,
  });
  const leaseUntil = new Date(now.getTime() + cfg.leaseMinutes * 60_000).toISOString();
  for (const id of picked) await applyEvent(store, id, { type: "start", leaseUntil }, now);

  const remainingReady = tasks.filter((t) => t.state.status === "READY").length - picked.length;
  return { paused: false, started: picked, reclaimed, unblocked, completedSplits, spendUsd, remainingReady };
}

/** Records a worker's result, charges spend, and materializes subtasks for a split. */
export async function recordOutcome(store: TaskStore, outcome: AttemptOutcome, now = new Date()): Promise<Task> {
  await store.addSpend(monthKey(now), outcome.usage.costUsd);
  if (outcome.kind === "split" && outcome.subtasks?.length) {
    for (const s of outcome.subtasks) await store.upsertSpec(s, initialState(s, now));
  }
  await applyEvent(store, outcome.taskId, { type: "outcome", outcome }, now);
  return (await store.get(outcome.taskId))!;
}

/** Called after a worker build ends. If the worker died before reporting, record an agent error. */
export async function finalizeAttempt(store: TaskStore, taskId: string, attempt: number, buildStatus: string, now = new Date()) {
  const t = await store.get(taskId);
  if (!t || t.state.status !== "IN_PROGRESS" || t.state.attempt !== attempt) return { recorded: false };
  await recordOutcome(
    store,
    {
      taskId,
      attempt,
      kind: "agent_error",
      feedback: `The worker build ended with status ${buildStatus} before reporting a result. Keep the change smaller and commit early.`,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
    },
    now,
  );
  return { recorded: true };
}

/** Seeds or updates specs; never resets the state of existing tasks. */
export async function seed(store: TaskStore, specs: TaskSpec[], now = new Date()) {
  let created = 0, updated = 0;
  for (const s of specs) (await store.upsertSpec(s, initialState(s, now))) === "created" ? created++ : updated++;
  return { created, updated };
}
