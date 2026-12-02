import { execFileSync } from "node:child_process";
import type { Event } from "../scheduler/transitions.js";
import { applyEvent, type TaskStore } from "../store/store.js";
import type { Task } from "../types.js";
import { branchFor } from "./client.js";

export interface PrInfo {
  number: number;
  headRefName: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  url: string;
}

export interface SyncAction {
  taskId: string;
  pr: number;
  event: Event["type"];
}

/**
 * Which store events the PRs on GitHub imply. Only IN_REVIEW tasks move, and only on the PR the
 * task records (or, if none is recorded, the newest PR from its branch), so an old closed PR from
 * an earlier attempt never sends a task back.
 */
export function reconcile(tasks: Task[], prs: PrInfo[]): SyncAction[] {
  const actions: SyncAction[] = [];
  for (const t of tasks) {
    if (t.state.status !== "IN_REVIEW") continue;
    const own = prs.filter((p) => p.headRefName === branchFor(t.spec.id));
    const pr = t.state.prNumber ? own.find((p) => p.number === t.state.prNumber) : own.sort((a, b) => b.number - a.number)[0];
    if (!pr || pr.state === "OPEN") continue;
    actions.push({ taskId: t.spec.id, pr: pr.number, event: pr.state === "MERGED" ? "pr_merged" : "pr_closed" });
  }
  return actions;
}

/** Tasks that are not IN_REVIEW but whose branch has a merged PR: the store missed a merge. */
export function drift(tasks: Task[], prs: PrInfo[]): string[] {
  const merged = new Set(prs.filter((p) => p.state === "MERGED").map((p) => p.headRefName));
  return tasks
    .filter((t) => ["READY", "FAILED", "BLOCKED"].includes(t.state.status) && t.state.prNumber && merged.has(branchFor(t.spec.id)))
    .map((t) => t.spec.id);
}

interface GhComment {
  author?: { login?: string };
  body?: string;
  state?: string;
}

export function closedFeedback(pr: number, reviews: GhComment[], comments: GhComment[]): string {
  const human = (c: GhComment) => !!c.author?.login && !c.author.login.endsWith("[bot]") && !!c.body?.trim();
  const parts = [
    ...reviews.filter(human).map((r) => `Review (${r.state ?? "COMMENTED"}): ${r.body!.trim()}`),
    ...comments.filter(human).map((c) => `Comment: ${c.body!.trim()}`),
  ];
  return parts.length
    ? `Human reviewer feedback on PR #${pr}, which was closed without merging:\n${parts.join("\n")}`
    : `PR #${pr} was closed without merging and without comments. Start again from main.`;
}

export type Gh = (...args: string[]) => string;
export const ghCli =
  (cwd: string): Gh =>
  (...args) =>
    execFileSync("gh", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export function listAgentPrs(gh: Gh): PrInfo[] {
  const out = gh("pr", "list", "--state", "all", "--limit", "500", "--json", "number,headRefName,state,url");
  return (JSON.parse(out || "[]") as PrInfo[]).filter((p) => p.headRefName.startsWith("agent/"));
}

/** Records merges and closes found on GitHub. Never merges or closes anything itself. */
export async function syncFromGitHub(store: TaskStore, gh: Gh, log: (m: string) => void = console.log) {
  const prs = listAgentPrs(gh);
  const tasks = await store.list();
  const actions = reconcile(tasks, prs);
  for (const a of actions) {
    if (a.event === "pr_merged") {
      await applyEvent(store, a.taskId, { type: "pr_merged" });
      log(`[sync] ${a.taskId}: PR #${a.pr} merged -> DONE`);
    } else {
      const v = JSON.parse(gh("pr", "view", String(a.pr), "--json", "reviews,comments")) as { reviews: GhComment[]; comments: GhComment[] };
      await applyEvent(store, a.taskId, { type: "pr_closed", feedback: closedFeedback(a.pr, v.reviews, v.comments) });
      log(`[sync] ${a.taskId}: PR #${a.pr} closed unmerged -> READY with the review comments as feedback`);
    }
  }
  const drifted = drift(await store.list(), prs);
  for (const id of drifted) log(`[sync] warning: ${id} has a merged agent PR but is not IN_REVIEW; check it with \`factory status\``);
  return { actions, drifted, open: prs.filter((p) => p.state === "OPEN") };
}
