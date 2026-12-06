export const ROLES = [
  "orchestrator",
  "reviewer",
  "platform",
  "ts-backend",
  "python-backend",
  "ai-engineer",
  "frontend",
  "security",
  "qa",
  "ops-docs",
  "triage",
] as const;
export type Role = (typeof ROLES)[number];

export type ModelTier = "haiku" | "sonnet" | "opus";

/** A task as authored in backlog YAML (after module expansion and ref resolution). */
export interface TaskSpec {
  id: string;
  epic: string;
  title: string;
  wave: number;
  role: Role;
  model?: ModelTier;
  depends_on: string[];
  owns_paths: string[];
  inputs: string[];
  srs: string[];
  adrs: string[];
  description?: string;
  acceptance: string[];
  done_when: string;
  max_attempts: number;
  /** After merge, the change reaches dev: a Vercel preview/dev deployment and the Supabase dev project migrations (ADR-0043). */
  deploys_dev: boolean;
}

/**
 * Lifecycle:
 *  BLOCKED -> READY (all deps DONE)
 *  READY -> IN_PROGRESS (picked by the loop)
 *  IN_PROGRESS -> IN_REVIEW (gates + reviewer passed, PR open; waits for a human merge)
 *  IN_PROGRESS -> READY (retry with feedback) | FAILED (attempts exhausted) | SPLIT (replaced by subtasks)
 *  IN_REVIEW -> DONE (PR merged) | READY (PR closed unmerged / changes requested by a human)
 *  FAILED -> READY (human requeues)
 */
export type TaskStatus = "BLOCKED" | "READY" | "IN_PROGRESS" | "IN_REVIEW" | "DONE" | "FAILED" | "SPLIT";

export interface TaskState {
  id: string;
  status: TaskStatus;
  attempt: number;
  lastFeedback?: string;
  branch?: string;
  prNumber?: number;
  prUrl?: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  /** ISO time the current IN_PROGRESS lease expires; a crashed worker is reclaimed after this. */
  leaseUntil?: string;
  updatedAt: string;
  /** Monotonic version for optimistic concurrency. */
  version: number;
}

export interface Task {
  spec: TaskSpec;
  state: TaskState;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  costUsd: number;
}

export interface GateResult {
  passed: boolean;
  results: { command: string; exitCode: number; durationMs: number; tail: string }[];
}

export interface ReviewVerdict {
  verdict: "approve" | "changes";
  summary: string;
  issues: { severity: "blocker" | "major" | "minor"; file?: string; message: string }[];
}

/** What a worker run reports back to the loop. */
export interface AttemptOutcome {
  taskId: string;
  attempt: number;
  kind: "pr_opened" | "gates_failed" | "review_changes" | "agent_error" | "split" | "no_changes";
  feedback?: string;
  branch?: string;
  prNumber?: number;
  prUrl?: string;
  usage: Usage;
  subtasks?: TaskSpec[];
}
