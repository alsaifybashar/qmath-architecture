import { describe, expect, it } from "vitest";
import { initialState, transition, TransitionError } from "../src/scheduler/transitions.js";
import type { AttemptOutcome } from "../src/types.js";
import { NOW, spec, state } from "./helpers.js";

const s = spec("A-01", { max_attempts: 2 });
const usage = { inputTokens: 10, outputTokens: 5, costUsd: 0.5 };
const outcome = (kind: AttemptOutcome["kind"], attempt = 1, extra: Partial<AttemptOutcome> = {}): AttemptOutcome => ({ taskId: "A-01", attempt, kind, usage, ...extra });

describe("transitions", () => {
  it("starts READY without deps, BLOCKED with deps", () => {
    expect(initialState(s, NOW).status).toBe("READY");
    expect(initialState(spec("A-02", { depends_on: ["A-01"] }), NOW).status).toBe("BLOCKED");
  });

  it("start bumps attempt, version and sets the lease", () => {
    const n = transition(s, state("A-01", "READY"), { type: "start", leaseUntil: "x" }, NOW);
    expect(n).toMatchObject({ status: "IN_PROGRESS", attempt: 1, version: 1, leaseUntil: "x" });
  });

  it("pr_opened -> IN_REVIEW, accumulates usage, clears lease and feedback", () => {
    const cur = state("A-01", "IN_PROGRESS", { attempt: 1, leaseUntil: "x", lastFeedback: "old", costUsd: 1 });
    const n = transition(s, cur, { type: "outcome", outcome: outcome("pr_opened", 1, { prNumber: 7, prUrl: "u", branch: "agent/A-01" }) }, NOW);
    expect(n).toMatchObject({ status: "IN_REVIEW", prNumber: 7, costUsd: 1.5, inputTokens: 10, leaseUntil: undefined, lastFeedback: undefined });
  });

  it("failures retry with feedback until max_attempts, then FAILED", () => {
    const first = transition(s, state("A-01", "IN_PROGRESS", { attempt: 1 }), { type: "outcome", outcome: outcome("gates_failed", 1, { feedback: "fix it" }) }, NOW);
    expect(first).toMatchObject({ status: "READY", lastFeedback: "fix it" });
    const last = transition(s, state("A-01", "IN_PROGRESS", { attempt: 2 }), { type: "outcome", outcome: outcome("review_changes", 2) }, NOW);
    expect(last.status).toBe("FAILED");
  });

  it("rejects a stale outcome", () => {
    expect(() => transition(s, state("A-01", "IN_PROGRESS", { attempt: 2 }), { type: "outcome", outcome: outcome("pr_opened", 1) }, NOW)).toThrow(TransitionError);
  });

  it("lease expiry counts as an attempt", () => {
    expect(transition(s, state("A-01", "IN_PROGRESS", { attempt: 1 }), { type: "lease_expired" }, NOW).status).toBe("READY");
    expect(transition(s, state("A-01", "IN_PROGRESS", { attempt: 2 }), { type: "lease_expired" }, NOW).status).toBe("FAILED");
  });

  it("human merge, close and requeue", () => {
    expect(transition(s, state("A-01", "IN_REVIEW"), { type: "pr_merged" }, NOW).status).toBe("DONE");
    const closed = transition(s, state("A-01", "IN_REVIEW", { prNumber: 3 }), { type: "pr_closed", feedback: "no" }, NOW);
    expect(closed).toMatchObject({ status: "READY", prNumber: undefined, lastFeedback: "no" });
    expect(transition(s, state("A-01", "FAILED", { attempt: 2 }), { type: "requeue" }, NOW)).toMatchObject({ status: "READY", attempt: 0 });
  });

  it("rejects illegal transitions", () => {
    expect(() => transition(s, state("A-01", "DONE"), { type: "start", leaseUntil: "x" }, NOW)).toThrow(TransitionError);
    expect(() => transition(s, state("A-01", "READY"), { type: "pr_merged" }, NOW)).toThrow(TransitionError);
    expect(() => transition(s, state("A-01", "BLOCKED"), { type: "requeue" }, NOW)).toThrow(TransitionError);
    expect(() => transition(s, state("A-01", "IN_PROGRESS", { attempt: 1 }), { type: "requeue" }, NOW)).toThrow(TransitionError);
    expect(() => transition(s, state("A-01", "IN_PROGRESS", { attempt: 1 }), { type: "unblock" }, NOW)).toThrow(TransitionError);
    expect(() => transition(s, state("A-01", "IN_PROGRESS", { attempt: 1 }), { type: "pr_closed" }, NOW)).toThrow(TransitionError);
  });
});

describe("set_feedback", () => {
  it("replaces feedback without changing status or attempts", () => {
    const s = spec("A-01");
    const next = transition(s, state("A-01", "READY", { attempt: 2, lastFeedback: "old" }), { type: "set_feedback", feedback: "new" });
    expect(next).toMatchObject({ status: "READY", attempt: 2, lastFeedback: "new", version: 1 });
    expect(() => transition(s, state("A-01", "IN_PROGRESS"), { type: "set_feedback", feedback: "x" })).toThrow();
  });
});
