import { describe, expect, it } from "vitest";
import { nextStep } from "../src/cli/auto.js";
import { lockedPackages, newVersions } from "../src/github/lockfile.js";
import { closedFeedback, drift, reconcile, syncFromGitHub, type Gh, type PrInfo } from "../src/github/sync.js";
import { seed } from "../src/loop/core.js";
import { applyEvent } from "../src/store/store.js";
import { NOW, spec, task, tmpStore } from "./helpers.js";

const pr = (number: number, id: string, state: PrInfo["state"]): PrInfo => ({ number, headRefName: `agent/${id}`, state, url: `u/${number}` });

describe("reconcile", () => {
  it("marks a merged PR's task DONE and a closed one's READY", () => {
    const tasks = [task(spec("A-01"), "IN_REVIEW", { prNumber: 5 }), task(spec("A-02"), "IN_REVIEW", { prNumber: 6 })];
    expect(reconcile(tasks, [pr(5, "A-01", "MERGED"), pr(6, "A-02", "CLOSED")])).toEqual([
      { taskId: "A-01", pr: 5, event: "pr_merged" },
      { taskId: "A-02", pr: 6, event: "pr_closed" },
    ]);
  });

  it("ignores open PRs, tasks not in review, and old PRs from earlier attempts", () => {
    const tasks = [
      task(spec("A-01"), "IN_REVIEW", { prNumber: 9 }),
      task(spec("A-02"), "READY"),
      task(spec("A-03"), "IN_REVIEW", { prNumber: 11 }),
    ];
    const prs = [pr(3, "A-01", "CLOSED"), pr(9, "A-01", "OPEN"), pr(4, "A-02", "MERGED"), pr(11, "A-03", "OPEN")];
    expect(reconcile(tasks, prs)).toEqual([]);
  });

  it("falls back to the newest PR from the branch when the task has no PR number", () => {
    const tasks = [task(spec("A-01"), "IN_REVIEW")];
    expect(reconcile(tasks, [pr(2, "A-01", "CLOSED"), pr(7, "A-01", "MERGED")])).toEqual([{ taskId: "A-01", pr: 7, event: "pr_merged" }]);
  });

  it("flags tasks whose PR merged while the store did not track it", () => {
    const tasks = [task(spec("A-01"), "READY", { prNumber: 3 }), task(spec("A-02"), "READY")];
    expect(drift(tasks, [pr(3, "A-01", "MERGED"), pr(4, "A-02", "MERGED")])).toEqual(["A-01"]);
  });
});

describe("closedFeedback", () => {
  it("keeps human reviews and comments and drops bots and empty bodies", () => {
    const f = closedFeedback(
      8,
      [{ author: { login: "alice" }, state: "CHANGES_REQUESTED", body: "Use SSM, not exports." }, { author: { login: "ci[bot]" }, body: "green" }],
      [{ author: { login: "bob" }, body: " " }, { author: { login: "bob" }, body: "Missing DLQ." }],
    );
    expect(f).toContain("PR #8");
    expect(f).toContain("Review (CHANGES_REQUESTED): Use SSM, not exports.");
    expect(f).toContain("Comment: Missing DLQ.");
    expect(f).not.toContain("green");
  });

  it("says so when there were no comments", () => {
    expect(closedFeedback(8, [], [])).toMatch(/without comments/);
  });
});

describe("syncFromGitHub", () => {
  it("applies merges and closes and never calls a mutating gh command", async () => {
    const store = tmpStore();
    await seed(store, [spec("A-01"), spec("A-02"), spec("A-03", { depends_on: ["A-01"] })], NOW);
    for (const [id, n] of [["A-01", 1], ["A-02", 2]] as const) {
      await applyEvent(store, id, { type: "start", leaseUntil: "x" }, NOW);
      await applyEvent(store, id, { type: "outcome", outcome: { taskId: id, attempt: 1, kind: "pr_opened", prNumber: n, usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 } } }, NOW);
    }
    const calls: string[][] = [];
    const gh: Gh = (...args) => {
      calls.push(args);
      if (args[1] === "list") return JSON.stringify([pr(1, "A-01", "MERGED"), pr(2, "A-02", "CLOSED"), { ...pr(3, "X", "OPEN"), headRefName: "feature/x" }]);
      if (args[1] === "view") return JSON.stringify({ reviews: [{ author: { login: "alice" }, state: "COMMENTED", body: "Split the handler." }], comments: [] });
      throw new Error(`unexpected gh ${args.join(" ")}`);
    };
    const r = await syncFromGitHub(store, gh, () => {});
    expect(r.actions.map((a) => a.event)).toEqual(["pr_merged", "pr_closed"]);
    expect((await store.get("A-01"))!.state.status).toBe("DONE");
    const a2 = (await store.get("A-02"))!.state;
    expect(a2.status).toBe("READY");
    expect(a2.lastFeedback).toContain("Split the handler.");
    expect(calls.every((c) => ["list", "view"].includes(c[1]!))).toBe(true);
    expect(await syncFromGitHub(store, gh, () => {})).toMatchObject({ actions: [] });
  });
});

const lock = (...keys: string[]) => `---
lockfileVersion: '9.0'
packages:
  '@pnpm/exe@12.16.1':
    resolution: {integrity: x}
---
lockfileVersion: '9.0'
importers: {}
packages:
${keys.map((k) => `  '${k}':\n    resolution: {integrity: x}`).join("\n")}
`;

describe("lockfile check", () => {
  it("reads package keys from every YAML document", () => {
    expect([...lockedPackages(lock("a@1.0.0", "b@2.0.0"))].sort()).toEqual(["@pnpm/exe@12.16.1", "a@1.0.0", "b@2.0.0"]);
  });

  it("accepts a merge that only combines both parents' versions", () => {
    expect(newVersions(lock("a@1.0.0", "b@2.0.0", "c@3.0.0"), lock("a@1.0.0", "c@3.0.0"), lock("a@1.0.0", "b@2.0.0"))).toEqual([]);
  });

  it("reports versions that neither parent locked", () => {
    expect(newVersions(lock("a@1.1.0", "b@2.0.0"), lock("a@1.0.0"), lock("b@2.0.0"))).toEqual(["a@1.1.0"]);
  });
});

describe("nextStep", () => {
  const s = spec("A-01");
  it("runs READY work, waits on open PRs, and stops otherwise", () => {
    expect(nextStep([task(s, "READY")], false)).toEqual({ kind: "run" });
    expect(nextStep([task(s, "IN_REVIEW"), task(spec("A-02"), "BLOCKED")], false).kind).toBe("wait");
    expect(nextStep([task(s, "DONE"), task(spec("A-02"), "BLOCKED")], false).kind).toBe("stop");
    expect(nextStep([task(s, "FAILED")], false)).toMatchObject({ kind: "stop", reason: expect.stringContaining("FAILED") });
  });

  it("stops when paused, even with READY work", () => {
    expect(nextStep([task(s, "READY")], true).kind).toBe("stop");
  });

  it("does not spin on READY tasks that could not start", () => {
    expect(nextStep([task(s, "READY"), task(spec("A-02"), "IN_REVIEW")], false, false).kind).toBe("wait");
    expect(nextStep([task(s, "READY")], false, false).kind).toBe("stop");
  });
});

describe("reviewer conventions", () => {
  it("gives the reviewer the repo's CLAUDE.md", async () => {
    const { conventions } = await import("../src/review/review.js");
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "factory-conv-"));
    expect(conventions(dir)).toBe("(none)");
    writeFileSync(join(dir, "CLAUDE.md"), "Node Lambdas use nodejs24.x");
    expect(conventions(dir)).toContain("nodejs24.x");
  });
});
