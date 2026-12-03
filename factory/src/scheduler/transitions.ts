import type { AttemptOutcome, TaskSpec, TaskState, TaskStatus } from "../types.js";

export type Event =
  | { type: "unblock" }
  | { type: "start"; leaseUntil: string }
  | { type: "outcome"; outcome: AttemptOutcome }
  | { type: "lease_expired" }
  | { type: "pr_merged" }
  | { type: "pr_closed"; feedback?: string }
  | { type: "requeue"; feedback?: string }
  | { type: "set_feedback"; feedback: string };

const ALLOWED: Record<TaskStatus, TaskStatus[]> = {
  BLOCKED: ["READY"],
  READY: ["IN_PROGRESS"],
  IN_PROGRESS: ["IN_REVIEW", "READY", "FAILED", "SPLIT"],
  IN_REVIEW: ["DONE", "READY"],
  FAILED: ["READY"],
  DONE: [],
  SPLIT: ["DONE"],
};

/**
 * Which statuses each event may be applied to. The target table above is not enough on its
 * own: READY is a legal target from both BLOCKED and IN_PROGRESS, so without this a stray
 * `requeue` or a late `unblock` could reset a task that a worker is still running.
 */
const SOURCE: Record<Event["type"], TaskStatus[]> = {
  unblock: ["BLOCKED"],
  start: ["READY"],
  outcome: ["IN_PROGRESS"],
  lease_expired: ["IN_PROGRESS"],
  pr_merged: ["IN_REVIEW", "SPLIT"],
  pr_closed: ["IN_REVIEW"],
  requeue: ["FAILED"],
  set_feedback: ["READY", "FAILED", "BLOCKED"],
};

export class TransitionError extends Error {}

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return ALLOWED[from].includes(to);
}

export function canApply(from: TaskStatus, ev: Event["type"]): boolean {
  return SOURCE[ev].includes(from);
}

/**
 * Pure state transition. The store applies the result with a conditional write on
 * `version`, so two loop executions can never both move the same task.
 */
export function transition(spec: TaskSpec, s: TaskState, ev: Event, now = new Date()): TaskState {
  const next = (status: TaskStatus, patch: Partial<TaskState> = {}): TaskState => {
    if (!canApply(s.status, ev.type) || !canTransition(s.status, status)) {
      throw new TransitionError(`${spec.id}: ${s.status} -> ${status} not allowed (${ev.type})`);
    }
    return { ...s, ...patch, status, updatedAt: now.toISOString(), version: s.version + 1 };
  };

  switch (ev.type) {
    case "unblock":
      return next("READY");
    case "start":
      return next("IN_PROGRESS", { attempt: s.attempt + 1, leaseUntil: ev.leaseUntil });
    case "lease_expired":
      // A crashed attempt counts as an attempt.
      return s.attempt >= spec.max_attempts
        ? next("FAILED", { leaseUntil: undefined, lastFeedback: "Worker lease expired on the final attempt." })
        : next("READY", { leaseUntil: undefined, lastFeedback: "Previous worker timed out or crashed; start from main again." });
    case "outcome": {
      const o = ev.outcome;
      if (o.attempt !== s.attempt) throw new TransitionError(`${spec.id}: stale outcome for attempt ${o.attempt} (now ${s.attempt})`);
      const acc = {
        leaseUntil: undefined,
        costUsd: s.costUsd + o.usage.costUsd,
        inputTokens: s.inputTokens + o.usage.inputTokens,
        outputTokens: s.outputTokens + o.usage.outputTokens,
      };
      switch (o.kind) {
        case "pr_opened":
          return next("IN_REVIEW", { ...acc, branch: o.branch, prNumber: o.prNumber, prUrl: o.prUrl, lastFeedback: undefined });
        case "split":
          return next("SPLIT", { ...acc, lastFeedback: o.feedback });
        case "gates_failed":
        case "review_changes":
        case "agent_error":
        case "no_changes":
          return s.attempt >= spec.max_attempts
            ? next("FAILED", { ...acc, lastFeedback: o.feedback, branch: o.branch ?? s.branch })
            : next("READY", { ...acc, lastFeedback: o.feedback, branch: o.branch ?? s.branch });
      }
      throw new TransitionError(`unknown outcome kind`);
    }
    case "pr_merged":
      return next("DONE");
    case "pr_closed":
      return next("READY", { lastFeedback: ev.feedback ?? "The PR was closed without merging. Re-read the review comments on it.", prNumber: undefined, prUrl: undefined });
    case "requeue":
      return next("READY", { attempt: 0, lastFeedback: ev.feedback });
    case "set_feedback":
      // An operator correcting the feedback the next attempt will see; the status does not change.
      if (!canApply(s.status, ev.type)) throw new TransitionError(`${spec.id}: cannot set feedback while ${s.status}`);
      return { ...s, lastFeedback: ev.feedback, updatedAt: now.toISOString(), version: s.version + 1 };
  }
}

export function initialState(spec: TaskSpec, now = new Date()): TaskState {
  return {
    id: spec.id,
    status: spec.depends_on.length === 0 ? "READY" : "BLOCKED",
    attempt: 0,
    costUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    updatedAt: now.toISOString(),
    version: 0,
  };
}
