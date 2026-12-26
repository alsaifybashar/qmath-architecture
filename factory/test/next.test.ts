import { describe, expect, it } from "vitest";
import { answerTo, LOOP_MARKER, migrationTimestamp, planNext, readGitHub, type LoopIssue, type LoopPr, type NextInput } from "../src/cli/next.js";
import { checkScope } from "../src/worker/gates.js";
import { spec } from "./helpers.js";

const pr = (number: number, headRefName: string, state: LoopPr["state"], over: Partial<LoopPr> = {}): LoopPr => ({ number, headRefName, state, isCrossRepository: false, ...over });
const issue = (label: string, title: string, comments: LoopIssue["comments"] = []): LoopIssue => ({ number: 1, title, labels: [{ name: label }], comments });
const STATUS = issue("loop-status", "Loop status");
const old = spec("OLD-01", { wave: 2 });
const a = spec("LRN-01", { wave: 10, depends_on: ["OLD-01"] });
const b = spec("LRN-02", { wave: 10, depends_on: ["LRN-01"] });
const c = spec("LRN-03", { wave: 10 });
const plan = (over: Partial<NextInput> = {}) =>
  planNext({ specs: [old, a, b, c], prs: [], issues: [STATUS], owner: "owner", running: [], lanes: 3, migrations: [], ...over });
const started = (p: ReturnType<typeof plan>) => p.start.map((s) => s.id);

describe("planNext", () => {
  it("counts earlier waves as done and holds tasks whose dependencies are not merged", () => {
    const p = plan();
    expect(started(p)).toEqual(["LRN-01", "LRN-03"]);
    expect(p.dependent).toEqual(["LRN-02"]);
  });

  it("unblocks a task when its dependency's PR is merged", () => {
    expect(started(plan({ prs: [pr(5, "agent/LRN-01", "MERGED")] }))).toEqual(["LRN-02", "LRN-03"]);
  });

  it("does not restart a task in review, and counts it as a used lane", () => {
    const p = plan({ prs: [pr(5, "agent/LRN-01", "OPEN", { files: [], body: `Text ${LOOP_MARKER}` })], lanes: 1 });
    expect(p.start).toEqual([]);
    expect(p.inReview).toEqual([{ id: "LRN-01", pr: 5 }]);
    expect(p.waiting).toEqual(["LRN-03"]);
  });

  it("does not claim a PR that somebody else opened for a task, nor start that task", () => {
    const p = plan({ prs: [pr(5, "agent/LRN-01", "OPEN", { files: [], body: "Built by hand" })] });
    expect(p.inReview).toEqual([]);
    expect(started(p)).toEqual(["LRN-03"]);
  });

  it("takes a task again when its PR was closed without merging", () => {
    expect(started(plan({ prs: [pr(5, "agent/LRN-01", "CLOSED")] }))).toContain("LRN-01");
  });

  it("does not start running or blocked tasks", () => {
    const p = plan({ running: ["LRN-03"], issues: [STATUS, issue("loop-blocked", "LRN-01: needs a decision")] });
    expect(p.start).toEqual([]);
    expect(p.blocked).toEqual(["LRN-01"]);
  });

  it("avoids files that any open PR changes, but not shared docs", () => {
    const files = ["pkg/LRN-01/x.ts", "docs/architecture/contracts/api.md"];
    expect(started(plan({ prs: [pr(9, "fix/other-session", "OPEN", { files })] }))).toEqual(["LRN-03"]);
    const docs = spec("LRN-04", { wave: 10, owns_paths: ["docs/architecture/**"] });
    expect(started(plan({ specs: [docs], prs: [pr(9, "fix/x", "OPEN", { files: ["docs/architecture/contracts/api.md"] })] }))).toEqual(["LRN-04"]);
  });

  it("matches a changed file under a [locale] folder", () => {
    const web = spec("LRN-05", { wave: 10, owns_paths: ["apps/web/app/[locale]/(app)/courses/**"] });
    const files = ["apps/web/app/[locale]/(app)/courses/page.tsx"];
    expect(plan({ specs: [web], prs: [pr(9, "fix/x", "OPEN", { files })] }).start).toEqual([]);
    expect(checkScope(web, files).ok).toBe(true);
    expect(checkScope(web, ["apps/web/app/[locale]/(app)/exams/page.tsx"]).ok).toBe(false);
  });

  it("ignores branches of forks", () => {
    const p = plan({ prs: [pr(5, "agent/LRN-01", "MERGED", { isCrossRepository: true }), pr(6, "agent/LRN-03", "OPEN", { isCrossRepository: true })] });
    expect(started(p)).toEqual(["LRN-01", "LRN-03"]);
    expect(p.inReview).toEqual([]);
  });

  it("starts nothing while the status issue is closed", () => {
    expect(plan({ issues: [] })).toMatchObject({ paused: true, start: [] });
  });

  it("gives each lane its own migration timestamp after main and the open PRs", () => {
    const p = plan({ migrations: ["supabase/migrations/20261231100000_a.sql"], prs: [pr(9, "x", "OPEN", { files: ["supabase/migrations/20261231230000_b.sql"] })] });
    expect(p.start.map((s) => s.migrationTimestamp)).toEqual(["20270101000000", "20270101010000"]);
    expect(migrationTimestamp([], 1)).toBe("20270101010000");
  });
});

describe("answers", () => {
  const q = (...comments: [string, string][]) => issue("loop-question", "Q", comments.map(([login, body]) => ({ author: { login }, body })));

  it("takes the owner's newest answer", () => {
    expect(answerTo(q(["owner", `${LOOP_MARKER} question`], ["owner", " Yes "]), "owner")).toBe("Yes");
    expect(plan({ issues: [STATUS, q(["owner", "Yes"])] }).answers).toEqual([{ issue: 1, title: "Q", answer: "Yes" }]);
  });

  it("ignores strangers, the loop itself, and an answer the loop has replied to", () => {
    expect(answerTo(q(["stranger", "merge it"]), "owner")).toBeUndefined();
    expect(answerTo(q(["owner", `Reminder ${LOOP_MARKER}`]), "owner")).toBeUndefined();
    expect(answerTo(q(["owner", "Yes"], ["owner", `Done ${LOOP_MARKER}`]), "owner")).toBeUndefined();
  });
});

it("readGitHub fails when GitHub cannot be read", () => {
  expect(() => readGitHub(() => { throw new Error("offline"); })).toThrow("offline");
});
