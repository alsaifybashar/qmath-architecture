import { Octokit } from "@octokit/rest";
import { createAppAuth } from "@octokit/auth-app";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import type { TaskSpec, TaskState } from "../types.js";

export interface GitHubAppSecret {
  appId: string;
  privateKey: string;
  installationId: string;
  webhookSecret: string;
}

export interface RepoRef {
  owner: string;
  repo: string;
  base: string;
}

export function repoFromEnv(env = process.env): RepoRef {
  const full = env.FACTORY_REPO;
  if (!full || !full.includes("/")) throw new Error("FACTORY_REPO must be set to <owner>/<repo>");
  const [owner, repo] = full.split("/") as [string, string];
  return { owner, repo, base: env.FACTORY_BASE_BRANCH ?? "main" };
}

let cached: GitHubAppSecret | undefined;
export async function loadAppSecret(secretId = process.env.FACTORY_GITHUB_SECRET_ID ?? "qmath-factory/github-app"): Promise<GitHubAppSecret> {
  if (cached) return cached;
  const r = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: secretId }));
  cached = JSON.parse(r.SecretString ?? "{}") as GitHubAppSecret;
  return cached;
}

export async function octokit(secret?: GitHubAppSecret): Promise<Octokit> {
  const s = secret ?? (await loadAppSecret());
  return new Octokit({ authStrategy: createAppAuth, auth: { appId: s.appId, privateKey: s.privateKey, installationId: s.installationId } });
}

/** Short-lived installation token for `git push` over HTTPS. */
export async function installationToken(secret?: GitHubAppSecret): Promise<string> {
  const s = secret ?? (await loadAppSecret());
  const auth = createAppAuth({ appId: s.appId, privateKey: s.privateKey, installationId: s.installationId });
  const { token } = await auth({ type: "installation" });
  return token;
}

export const branchFor = (taskId: string) => `agent/${taskId}`;
export const taskIdFromBranch = (branch: string) => (branch.startsWith("agent/") ? branch.slice("agent/".length) : undefined);

export function prBody(spec: TaskSpec, state: TaskState, review: string, gates: string, notes?: string): string {
  return `## ${spec.id}: ${spec.title}

**Epic:** ${spec.epic} · **Wave:** ${spec.wave} · **Role:** ${spec.role} · **Attempt:** ${state.attempt}/${spec.max_attempts}
**SRS:** ${spec.srs.join(", ") || "-"} · **ADRs:** ${spec.adrs.join(", ") || "-"}

### Done when
${spec.done_when}

### Gates
${gates}

### Automated review
${review}
${notes ? `\n### Agent notes\nWritten by the agent for the reviewer: decisions, gaps outside its owned paths, and doc inconsistencies.\n\n${notes.replace(/^# .*\n+/, "")}\n` : ""}
---
Opened by Qmath Factory. Merge to mark the task DONE; close without merging to send it back to the agent with your review comments.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
`;
}

/** Creates the PR for the task branch, or updates the existing open one. */
export async function openOrUpdatePr(gh: Octokit, repo: RepoRef, spec: TaskSpec, title: string, body: string) {
  const head = branchFor(spec.id);
  const existing = await gh.pulls.list({ owner: repo.owner, repo: repo.repo, head: `${repo.owner}:${head}`, state: "open" });
  const pr = existing.data[0]
    ? (await gh.pulls.update({ owner: repo.owner, repo: repo.repo, pull_number: existing.data[0].number, title, body })).data
    : (await gh.pulls.create({ owner: repo.owner, repo: repo.repo, head, base: repo.base, title, body, draft: false })).data;
  await gh.issues.addLabels({ owner: repo.owner, repo: repo.repo, issue_number: pr.number, labels: ["agent", `wave-${spec.wave}`, `role:${spec.role}`, `epic:${spec.epic}`] });
  return { number: pr.number, url: pr.html_url };
}

/** Human review comments on a closed PR become feedback for the next attempt. */
export async function humanFeedback(gh: Octokit, repo: RepoRef, prNumber: number): Promise<string> {
  const [reviews, comments] = await Promise.all([
    gh.pulls.listReviews({ owner: repo.owner, repo: repo.repo, pull_number: prNumber }),
    gh.pulls.listReviewComments({ owner: repo.owner, repo: repo.repo, pull_number: prNumber }),
  ]);
  const human = (login?: string) => !!login && !login.endsWith("[bot]");
  const parts = [
    ...reviews.data.filter((r) => human(r.user?.login) && r.body).map((r) => `Review (${r.state}): ${r.body}`),
    ...comments.data.filter((c) => human(c.user?.login)).map((c) => `${c.path}:${c.line ?? c.original_line ?? "?"}: ${c.body}`),
  ];
  return parts.length ? `Human reviewer feedback on PR #${prNumber}:\n${parts.join("\n")}` : `PR #${prNumber} was closed without merging and without comments.`;
}
