import { describe, expect, it } from "vitest";
import { DEFAULT_LOOP_CONFIG, finalizeAttempt, planIteration, recordOutcome, seed } from "../src/loop/core.js";
import { applyEvent, ConflictError, monthKey } from "../src/store/store.js";
import { NOW, spec, tmpStore } from "./helpers.js";

const cfg = { ...DEFAULT_LOOP_CONFIG, monthlyCapUsd: 50, reservePerTaskUsd: 8 };
const zero = { inputTokens: 0, outputTokens: 0, costUsd: 0 };

describe("loop core", () => {
  it("seeds without resetting existing state", async () => {
    const store = tmpStore();
    expect(await seed(store, [spec("A-01"), spec("A-02", { depends_on: ["A-01"] })], NOW)).toEqual({ created: 2, updated: 0 });
    await applyEvent(store, "A-01", { type: "start", leaseUntil: "x" }, NOW);
    expect(await seed(store, [spec("A-01", { title: "renamed" })], NOW)).toEqual({ created: 0, updated: 1 });
    const a = (await store.get("A-01"))!;
    expect(a.spec.title).toBe("renamed");
    expect(a.state.status).toBe("IN_PROGRESS");
  });

  it("runs a task from READY to DONE and unblocks its dependent", async () => {
    const store = tmpStore();
    await seed(store, [spec("A-01"), spec("A-02", { depends_on: ["A-01"] })], NOW);

    const p1 = await planIteration(store, cfg, NOW);
    expect(p1.started).toEqual(["A-01"]);
    expect((await store.get("A-01"))!.state.leaseUntil).toBeDefined();

    await recordOutcome(store, { taskId: "A-01", attempt: 1, kind: "pr_opened", prNumber: 1, usage: { ...zero, costUsd: 3 } }, NOW);
    expect((await store.get("A-01"))!.state.status).toBe("IN_REVIEW");
    expect(await store.getSpend(monthKey(NOW))).toBe(3);

    await applyEvent(store, "A-01", { type: "pr_merged" }, NOW);
    const p2 = await planIteration(store, cfg, NOW);
    expect(p2.unblocked).toEqual(["A-02"]);
    expect(p2.started).toEqual(["A-02"]);
  });

  it("reclaims expired leases", async () => {
    const store = tmpStore();
    await seed(store, [spec("A-01")], NOW);
    await planIteration(store, { ...cfg, leaseMinutes: 1 }, NOW);
    const later = new Date(NOW.getTime() + 5 * 60_000);
    const p = await planIteration(store, cfg, later);
    expect(p.reclaimed).toEqual(["A-01"]);
    // It is READY again and picked up in the same iteration with attempt 2.
    expect(p.started).toEqual(["A-01"]);
    expect((await store.get("A-01"))!.state.attempt).toBe(2);
  });

  it("pauses at the budget cap and while paused", async () => {
    const store = tmpStore();
    await seed(store, [spec("A-01")], NOW);
    await store.addSpend(monthKey(NOW), 60);
    const p = await planIteration(store, cfg, NOW);
    expect(p).toMatchObject({ paused: true, started: [] });
    expect(await store.isPaused()).toBe(true);
    expect((await planIteration(store, cfg, NOW)).reason).toMatch(/paused/);
  });

  it("materializes subtasks on split and completes the parent when they are done", async () => {
    const store = tmpStore();
    const parent = spec("A-01");
    await seed(store, [parent, spec("B-01", { depends_on: ["A-01"] })], NOW);
    await planIteration(store, cfg, NOW);
    const subs = [spec("A-01a", { owns_paths: ["x/**"] }), spec("A-01b", { owns_paths: ["y/**"], depends_on: ["A-01a"] })];
    await recordOutcome(store, { taskId: "A-01", attempt: 1, kind: "split", subtasks: subs, usage: zero }, NOW);
    expect((await store.get("A-01"))!.state.status).toBe("SPLIT");
    expect((await store.get("A-01b"))!.state.status).toBe("BLOCKED");

    for (const id of ["A-01a", "A-01b"]) {
      const p = await planIteration(store, cfg, NOW);
      expect(p.started).toContain(id);
      await recordOutcome(store, { taskId: id, attempt: 1, kind: "pr_opened", usage: zero }, NOW);
      await applyEvent(store, id, { type: "pr_merged" }, NOW);
    }
    const p = await planIteration(store, cfg, NOW);
    expect(p.completedSplits).toEqual(["A-01"]);
    expect(p.started).toEqual(["B-01"]);
  });

  it("finalizeAttempt records an agent error only for a still-running attempt", async () => {
    const store = tmpStore();
    await seed(store, [spec("A-01")], NOW);
    await planIteration(store, cfg, NOW);
    expect(await finalizeAttempt(store, "A-01", 1, "FAILED", NOW)).toEqual({ recorded: true });
    const t = (await store.get("A-01"))!;
    expect(t.state.status).toBe("READY");
    expect(t.state.lastFeedback).toMatch(/FAILED/);
    expect(await finalizeAttempt(store, "A-01", 1, "FAILED", NOW)).toEqual({ recorded: false });
  });

  it("store rejects writes with a stale version", async () => {
    const store = tmpStore();
    await seed(store, [spec("A-01")], NOW);
    const t = (await store.get("A-01"))!;
    await store.putState({ ...t.state, version: 1 }, 0);
    await expect(store.putState({ ...t.state, version: 1 }, 0)).rejects.toBeInstanceOf(ConflictError);
  });

  it("lock is exclusive per owner until released", async () => {
    const store = tmpStore();
    expect(await store.acquireLock("a", 60)).toBe(true);
    expect(await store.acquireLock("b", 60)).toBe(false);
    expect(await store.acquireLock("a", 60)).toBe(true);
    await store.releaseLock("a");
    expect(await store.acquireLock("b", 60)).toBe(true);
  });
});
