import picomatch from "picomatch";
import { branchFor, taskIdFromBranch } from "../github/client.js";
import type { Gh } from "../github/sync.js";
import { selectReady, unblockable } from "../scheduler/select.js";
import type { Task, TaskSpec, TaskStatus } from "../types.js";
import { ALWAYS_ALLOWED } from "../worker/gates.js";

/** Tasks before this wave were built before the loop; they count as done (ADR-0056). */
export const FIRST_LOOP_WAVE = 10;
/** Every comment and issue the loop writes carries this: it posts through the owner's account, so the login alone proves nothing. */
export const LOOP_MARKER = "<!-- qmath-loop -->";

export interface LoopPr {
  number: number;
  headRefName: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  isCrossRepository: boolean;
  /** Read for open PRs only. */
  body?: string;
  /** Changed files; read for open PRs only. */
  files?: string[];
}

export interface LoopIssue {
  number: number;
  title: string;
  labels: { name: string }[];
  comments: { author?: { login?: string }; body?: string }[];
}

export interface NextInput {
  specs: TaskSpec[];
  prs: LoopPr[];
  issues: LoopIssue[];
  owner: string;
  /** Tasks whose builder is at work but has no PR yet. */
  running: string[];
  lanes: number;
  /** File names under supabase/migrations on main. */
  migrations: string[];
}

export interface NextPlan {
  paused: boolean;
  start: { id: string; title: string; role: string; branch: string; migrationTimestamp: string }[];
  /** PRs the loop opened; a person may use an agent/<ID> branch too, and those PRs are not the loop's to merge. */
  inReview: { id: string; pr: number }[];
  blocked: string[];
  /** READY tasks not started now: no free lane, or their files are locked. */
  waiting: string[];
  /** Tasks that wait for another task. */
  dependent: string[];
  answers: { issue: number; title: string; answer: string }[];
}

const hasLabel = (i: LoopIssue, name: string) => i.labels.some((l) => l.name === name);

/** The owner's newest comment on a question, unless the loop has written after it. Anyone can comment on a public repo. */
export function answerTo(issue: LoopIssue, owner: string): string | undefined {
  const trusted = issue.comments.filter((c) => c.author?.login === owner && c.body?.trim());
  const last = trusted.at(-1)?.body;
  return last && !last.includes(LOOP_MARKER) ? last.trim() : undefined;
}

/** `lane` hours after the newest migration, so lanes get different timestamps. */
export function migrationTimestamp(migrations: string[], lane: number): string {
  const newest = migrations.map((m) => /(?:^|\/)(\d{14})_/.exec(m)?.[1]).filter((x) => x !== undefined).sort().at(-1) ?? "20270101000000";
  const [, y, mo, d, h, mi, s] = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(newest)!.map(Number);
  return new Date(Date.UTC(y!, mo! - 1, d!, h! + lane, mi!, s!)).toISOString().replace(/\D/g, "").slice(0, 14);
}

export function planNext(input: NextInput): NextPlan {
  const { specs, issues, owner, lanes } = input;
  // A fork can name its branch agent/<ID>, so only branches of this repository say anything about a task.
  const own = input.prs.filter((p) => !p.isCrossRepository);
  const merged = new Set(own.filter((p) => p.state === "MERGED").map((p) => p.headRefName));
  const open = own.filter((p) => p.state === "OPEN");
  const openByBranch = new Map(open.map((p) => [p.headRefName, p]));
  const blocked = new Set(issues.filter((i) => hasLabel(i, "loop-blocked")).map((i) => i.title.split(":")[0]!.trim()));

  const statusOf = (s: TaskSpec): TaskStatus => {
    if (s.wave < FIRST_LOOP_WAVE || merged.has(branchFor(s.id))) return "DONE";
    if (blocked.has(s.id)) return "FAILED";
    if (openByBranch.has(branchFor(s.id)) || input.running.includes(s.id)) return "IN_PROGRESS";
    return "BLOCKED";
  };
  const asTask = (spec: TaskSpec, status: TaskStatus): Task => ({
    spec,
    state: { id: spec.id, status, attempt: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, updatedAt: "", version: 0 },
  });
  const tasks = specs.map((s) => asTask(s, statusOf(s)));
  const ready = new Set(unblockable(tasks));
  for (const t of tasks) if (ready.has(t.spec.id)) t.state.status = "READY";

  // Every open PR locks the files it changes, whoever opened it. Shared docs would serialize all work.
  const shared = picomatch(ALWAYS_ALLOWED, { dot: true });
  const locks = open.map((p) =>
    asTask({ ...EMPTY, id: `pr-${p.number}`, owns_paths: (p.files ?? []).filter((f) => !shared(f)) }, "IN_REVIEW"),
  );

  const paused = !issues.some((i) => hasLabel(i, "loop-status"));
  const picked = paused
    ? []
    : selectReady([...tasks, ...locks], { limit: lanes, maxConcurrent: lanes, budgetRemainingUsd: Infinity, reservePerTaskUsd: 0 });

  const byId = new Map(specs.map((s) => [s.id, s]));
  const known = [...input.migrations, ...open.flatMap((p) => (p.files ?? []).filter((f) => f.startsWith("supabase/migrations/")))];
  const ids = (status: TaskStatus) => tasks.filter((t) => t.state.status === status).map((t) => t.spec.id);
  const busy = ids("IN_PROGRESS").length;
  return {
    paused,
    start: picked.map((id, i) => ({
      id,
      title: byId.get(id)!.title,
      role: byId.get(id)!.role,
      branch: branchFor(id),
      migrationTimestamp: migrationTimestamp(known, busy + i + 1),
    })),
    inReview: open.flatMap((p) => {
      const id = taskIdFromBranch(p.headRefName);
      return id && byId.has(id) && p.body?.includes(LOOP_MARKER) ? [{ id, pr: p.number }] : [];
    }),
    blocked: ids("FAILED"),
    waiting: ids("READY").filter((id) => !picked.includes(id)),
    dependent: ids("BLOCKED"),
    answers: issues
      .filter((i) => hasLabel(i, "loop-question") || hasLabel(i, "loop-blocked"))
      .flatMap((i) => {
        const answer = answerTo(i, owner);
        return answer ? [{ issue: i.number, title: i.title, answer }] : [];
      }),
  };
}

const EMPTY: TaskSpec = {
  id: "", epic: "", title: "", wave: 0, role: "orchestrator", depends_on: [], owns_paths: [], inputs: [], srs: [], adrs: [],
  acceptance: [], done_when: "", max_attempts: 0, deploys_dev: false,
};

/** Reads GitHub. Any failed call throws: a missing PR or issue would look like a free lane. */
export function readGitHub(gh: Gh): Pick<NextInput, "prs" | "issues" | "owner"> {
  const list = (...args: string[]) => JSON.parse(gh(...args) || "[]");
  const prs = list("pr", "list", "--state", "all", "--limit", "5000", "--json", "number,headRefName,state,isCrossRepository") as LoopPr[];
  for (const p of prs) {
    if (p.state !== "OPEN" || p.isCrossRepository) continue;
    p.files = gh("pr", "diff", String(p.number), "--name-only").split("\n").filter(Boolean);
    p.body = gh("pr", "view", String(p.number), "--json", "body", "--jq", ".body");
  }
  const issues = ["loop-status", "loop-question", "loop-blocked"].flatMap(
    (label) => list("issue", "list", "--state", "open", "--label", label, "--limit", "200", "--json", "number,title,labels,comments") as LoopIssue[],
  );
  return { prs, issues, owner: gh("repo", "view", "--json", "owner", "--jq", ".owner.login") };
}
