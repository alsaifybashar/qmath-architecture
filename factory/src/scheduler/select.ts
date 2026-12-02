import type { Task, TaskStatus } from "../types.js";
import { pathSetsOverlap } from "./paths.js";

export interface SelectOptions {
  /** Max tasks to start in this loop iteration. */
  limit: number;
  /** Remaining monthly budget in USD; when <= reserve, nothing is selected. */
  budgetRemainingUsd: number;
  /** Estimated cost reserved per started task. */
  reservePerTaskUsd: number;
  /** Max tasks running at the same time across loop executions. */
  maxConcurrent: number;
  /** Only pick tasks from these waves (undefined = all). */
  waves?: number[];
}

const DONE: TaskStatus = "DONE";

/** BLOCKED tasks whose dependencies are all DONE should become READY. */
export function unblockable(tasks: Task[]): string[] {
  const status = new Map(tasks.map((t) => [t.spec.id, t.state.status]));
  return tasks
    .filter((t) => t.state.status === "BLOCKED" && t.spec.depends_on.every((d) => status.get(d) === DONE))
    .map((t) => t.spec.id);
}

/** IN_PROGRESS tasks whose lease has expired (worker crashed or timed out). */
export function expiredLeases(tasks: Task[], now: Date): string[] {
  return tasks
    .filter((t) => t.state.status === "IN_PROGRESS" && t.state.leaseUntil && new Date(t.state.leaseUntil) < now)
    .map((t) => t.spec.id);
}

/**
 * Picks the next tasks to start. Priority: lower wave, then more dependents waiting
 * (unblocks the most work), then ID. Never picks two tasks whose owned paths overlap,
 * nor a task overlapping a running or in-review task (its PR is still open).
 */
export function selectReady(tasks: Task[], opts: SelectOptions): string[] {
  const running = tasks.filter((t) => t.state.status === "IN_PROGRESS");
  const locked = tasks.filter((t) => t.state.status === "IN_PROGRESS" || t.state.status === "IN_REVIEW");
  const slots = Math.min(opts.limit, opts.maxConcurrent - running.length);
  if (slots <= 0) return [];

  const status = new Map(tasks.map((t) => [t.spec.id, t.state.status]));
  const fanOut = new Map<string, number>();
  for (const t of tasks) for (const d of t.spec.depends_on) fanOut.set(d, (fanOut.get(d) ?? 0) + 1);

  const candidates = tasks
    .filter((t) => t.state.status === "READY")
    .filter((t) => t.spec.depends_on.every((d) => status.get(d) === DONE))
    .filter((t) => !opts.waves || opts.waves.includes(t.spec.wave))
    .sort(
      (a, b) =>
        a.spec.wave - b.spec.wave ||
        (fanOut.get(b.spec.id) ?? 0) - (fanOut.get(a.spec.id) ?? 0) ||
        a.spec.id.localeCompare(b.spec.id),
    );

  const picked: Task[] = [];
  let budget = opts.budgetRemainingUsd;
  for (const c of candidates) {
    if (picked.length >= slots) break;
    if (budget < opts.reservePerTaskUsd) break;
    const clash = [...locked, ...picked].some((o) => pathSetsOverlap(o.spec.owns_paths, c.spec.owns_paths));
    if (clash) continue;
    picked.push(c);
    budget -= opts.reservePerTaskUsd;
  }
  return picked.map((t) => t.spec.id);
}
