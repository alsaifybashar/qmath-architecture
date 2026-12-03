import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { AttemptOutcome, Task, TaskSpec, Usage } from "../types.js";
import { addUsage, tierFor, ZERO_USAGE } from "../models.js";
import { runAgent, type AgentRunInput } from "./agent.js";
import { NOTES_FILE, rolePrompt, SPLIT_FILE, taskPrompt } from "./prompt.js";
import { checkScope, onlyAddsDependencies, runGates } from "./gates.js";
import { git, gitOk } from "./exec.js";
import { triageGateFailure } from "../triage/triage.js";
import { formatVerdict, reviewDiff } from "../review/review.js";
import { branchFor } from "../github/client.js";

export interface AttemptContext {
  /** Clean checkout of the repo; the attempt runs here. */
  repoDir: string;
  /** Directory containing factory/agents (normally `${repoDir}/factory`). */
  factoryDir: string;
  base: string;
  /** Pushes the task branch and opens/updates the PR. Injected so run-local can skip GitHub. */
  publish: (spec: TaskSpec, summary: { review: string; gates: string; notes?: string }) => Promise<{ prNumber?: number; prUrl?: string }>;
  /** Pushes the branch without opening a PR (used when the attempt fails, so progress is kept). */
  pushBranch: (spec: TaskSpec) => Promise<void>;
  /** Per-attempt cost ceiling for the coding agent. */
  maxAgentCostUsd: number;
  /** Credentials for the coding agent (the narrow agent role in CodeBuild; undefined locally). */
  agentCredentials?: AgentRunInput["awsCredentials"];
  log: (msg: string) => void;
}

const SplitSchema = z.object({
  reason: z.string(),
  subtasks: z
    .array(z.object({ title: z.string(), description: z.string().optional(), owns_paths: z.array(z.string()).min(1), acceptance: z.array(z.string()).min(1), done_when: z.string() }))
    .min(2)
    .max(5),
});

/** Runs one complete attempt for a task: agent -> scope check -> gates -> review -> PR. */
export async function runAttempt(task: Task, ctx: AttemptContext): Promise<AttemptOutcome> {
  const { spec, state } = task;
  const branch = branchFor(spec.id);
  let usage: Usage = { ...ZERO_USAGE };
  const out = (kind: AttemptOutcome["kind"], extra: Partial<AttemptOutcome> = {}): AttemptOutcome => ({ taskId: spec.id, attempt: state.attempt, kind, usage, branch, ...extra });

  prepareBranch(ctx.repoDir, ctx.base, branch, Boolean(state.lastFeedback));
  const startSha = git(ctx.repoDir, "rev-parse", `origin/${ctx.base}`);

  ctx.log(`[${spec.id}] agent start (role=${spec.role}, attempt=${state.attempt})`);
  const agent = await runAgent({
    cwd: ctx.repoDir,
    role: spec.role,
    tier: tierFor(spec.role, spec.model),
    systemPromptAppend: rolePrompt(ctx.factoryDir, spec.role),
    prompt: taskPrompt(ctx.repoDir, spec, state),
    maxCostUsd: ctx.maxAgentCostUsd,
    awsCredentials: ctx.agentCredentials,
  });
  usage = addUsage(usage, agent.usage);
  ctx.log(`[${spec.id}] agent done: ${agent.subtype}, turns=${agent.turns}, cost=$${agent.usage.costUsd}`);

  // Split request.
  const splitPath = join(ctx.repoDir, SPLIT_FILE);
  if (existsSync(splitPath)) {
    const parsed = SplitSchema.safeParse(JSON.parse(readFileSync(splitPath, "utf8")));
    rmSync(splitPath);
    if (parsed.success) return out("split", { feedback: parsed.data.reason, subtasks: toSubtasks(spec, parsed.data) });
    return out("agent_error", { feedback: `Invalid ${SPLIT_FILE}: ${parsed.error.message}` });
  }

  commitLeftovers(ctx.repoDir, spec);
  const notes = takeNotes(ctx.repoDir, spec);
  const changed = git(ctx.repoDir, "diff", "--name-only", `${startSha}...HEAD`).split("\n").filter(Boolean);
  if (changed.length === 0) {
    return out(agent.ok ? "no_changes" : "agent_error", {
      feedback: agent.ok
        ? "You finished without changing any files. Implement the task."
        : `The agent run ended with ${agent.subtype} before producing changes.${agent.error ? `\n${agent.error.slice(0, 1_000)}` : ""}`,
    });
  }

  const show = (ref: string, f: string) => (gitOk(ctx.repoDir, "cat-file", "-e", `${ref}:${f}`) ? git(ctx.repoDir, "show", `${ref}:${f}`) : undefined);
  const scope = checkScope(spec, changed, (f) => onlyAddsDependencies(show(startSha, f), show("HEAD", f)));
  if (!scope.ok) {
    await ctx.pushBranch(spec);
    return out("review_changes", {
      feedback:
        `Your change touched files outside the task's owned paths. Revert them (record needed changes in .factory/notes.md instead).\n` +
        [...scope.forbidden.map((f) => `- forbidden: ${f}`), ...scope.outOfScope.map((f) => `- out of scope: ${f}`)].join("\n"),
    });
  }

  ctx.log(`[${spec.id}] gates: ${spec.acceptance.length} command(s)`);
  const gates = await runGates(spec, ctx.repoDir);
  const gateSummary = gates.results.map((r) => `- \`${r.command}\` → exit ${r.exitCode} (${Math.round(r.durationMs / 1000)}s)`).join("\n");
  if (!gates.passed) {
    const t = await triageGateFailure(spec, gates);
    usage = addUsage(usage, t.usage);
    await ctx.pushBranch(spec);
    return out("gates_failed", { feedback: t.feedback });
  }

  const diff = git(ctx.repoDir, "diff", `${startSha}...HEAD`);
  const previousReview = state.lastFeedback?.startsWith("Reviewer verdict:") ? state.lastFeedback : undefined;
  const review = await reviewDiff(ctx.repoDir, spec, diff, notes ? `${gateSummary}\n\nAuthor's notes:\n${notes}` : gateSummary, previousReview);
  usage = addUsage(usage, review.usage);
  const reviewText = formatVerdict(review.verdict);
  ctx.log(`[${spec.id}] review: ${review.verdict.verdict}`);
  if (review.verdict.verdict === "changes") {
    await ctx.pushBranch(spec);
    return out("review_changes", { feedback: reviewText });
  }

  const pr = await ctx.publish(spec, { review: reviewText, gates: gateSummary, notes });
  return out("pr_opened", { prNumber: pr.prNumber, prUrl: pr.prUrl, feedback: reviewText });
}

/** On a retry, continue from the pushed task branch rebased onto base; otherwise start fresh from base. */
/**
 * Build output and caches the agent's tools create while it works. They go in the clone's
 * `.git/info/exclude` (local only, never committed), so the harness's `git add -A` can't sweep them
 * into the task's commit, whatever the repo's own .gitignore says yet.
 */
export const LOCAL_EXCLUDES = ["node_modules/", ".turbo/", "dist/", "build/", "coverage/", "cdk.out/", "*.tsbuildinfo", ".pytest_cache/", "__pycache__/", ".venv/", ".eslintcache"];

export function writeLocalExcludes(repo: string) {
  const path = join(repo, ".git", "info", "exclude");
  mkdirSync(dirname(path), { recursive: true });
  const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
  const missing = LOCAL_EXCLUDES.filter((p) => !existing.split("\n").includes(p));
  if (missing.length) appendFileSync(path, `${existing.endsWith("\n") || !existing ? "" : "\n"}# qmath-factory: build output\n${missing.join("\n")}\n`);
}

function prepareBranch(repo: string, base: string, branch: string, retry: boolean) {
  writeLocalExcludes(repo);
  git(repo, "fetch", "origin", base);
  const remoteExists = retry && gitOk(repo, "fetch", "origin", `${branch}:refs/remotes/origin/${branch}`);
  if (remoteExists) {
    git(repo, "checkout", "-B", branch, `origin/${branch}`);
    if (!gitOk(repo, "rebase", `origin/${base}`)) {
      gitOk(repo, "rebase", "--abort");
      git(repo, "checkout", "-B", branch, `origin/${base}`);
    }
  } else {
    git(repo, "checkout", "-B", branch, `origin/${base}`);
  }
}

/**
 * The agent's .factory/notes.md is for the reviewer and the human, not for main: if every PR
 * committed it, the second PR to merge would conflict. Read it, remove it from the branch, and return
 * its text so it goes into the review and the PR description instead.
 */
export function takeNotes(repo: string, spec: Pick<TaskSpec, "id">): string | undefined {
  const path = join(repo, NOTES_FILE);
  if (!existsSync(path)) return undefined;
  const text = readFileSync(path, "utf8").trim();
  git(repo, "rm", "-q", "-f", "--ignore-unmatch", NOTES_FILE);
  rmSync(path, { force: true });
  if (!gitOk(repo, "diff", "--cached", "--quiet")) {
    git(repo, "-c", "user.name=qmath-factory", "-c", "user.email=factory@qmath.invalid", "commit", "-q", "-m", `${spec.id}: move agent notes to the PR description`);
  }
  return text || undefined;
}

function commitLeftovers(repo: string, spec: TaskSpec) {
  git(repo, "add", "-A");
  if (!gitOk(repo, "diff", "--cached", "--quiet")) {
    git(repo, "-c", "user.name=qmath-factory", "-c", "user.email=factory@qmath.invalid", "commit", "-m", `${spec.id}: ${spec.title}\n\nCo-Authored-By: Claude <noreply@anthropic.com>`);
  }
}

function toSubtasks(parent: TaskSpec, split: z.infer<typeof SplitSchema>): TaskSpec[] {
  return split.subtasks.map((s, i) => {
    const id = `${parent.id}${String.fromCharCode(97 + i)}`;
    return {
      ...parent,
      id,
      title: s.title.slice(0, 120),
      description: s.description,
      owns_paths: s.owns_paths,
      acceptance: s.acceptance,
      done_when: s.done_when,
      // Subtasks run in sequence: each depends on the previous one and on the parent's deps.
      depends_on: i === 0 ? parent.depends_on : [`${parent.id}${String.fromCharCode(97 + i - 1)}`],
    };
  });
}
