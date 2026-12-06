/**
 * CodeBuild entry point: one build = one attempt of one task.
 *   node --import tsx factory/src/worker/main.ts --task PLT-03 --attempt 2
 * Env: FACTORY_TABLE, FACTORY_REPO (<owner>/<repo>), FACTORY_BASE_BRANCH, FACTORY_GITHUB_SECRET_ID, FACTORY_AGENT_ROLE_ARN,
 *      FACTORY_PROVIDER (anthropic|bedrock), ANTHROPIC_API_KEY (anthropic), FACTORY_BEDROCK_REGION (bedrock),
 *      FACTORY_MAX_AGENT_COST_USD.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DynamoTaskStore } from "../store/dynamo.js";
import { recordOutcome } from "../loop/core.js";
import { runAttempt } from "./attempt.js";
import { agentCredentials } from "./credentials.js";
import { checkProviderCredentials } from "../models.js";
import { git, setGitAuth } from "./exec.js";
import { branchFor, installationToken, loadAppSecret, octokit, openOrUpdatePr, prBody, repoFromEnv } from "../github/client.js";

async function main() {
  const { values } = parseArgs({ options: { task: { type: "string" }, attempt: { type: "string" } } });
  if (!values.task || !values.attempt) throw new Error("--task and --attempt are required");
  const table = process.env.FACTORY_TABLE;
  if (!table) throw new Error("FACTORY_TABLE is required");

  checkProviderCredentials();
  const store = new DynamoTaskStore(table);
  const task = await store.get(values.task);
  if (!task) throw new Error(`unknown task ${values.task}`);
  if (task.state.status !== "IN_PROGRESS" || task.state.attempt !== Number(values.attempt)) {
    console.log(`[worker] ${values.task} is ${task.state.status} attempt ${task.state.attempt}; nothing to do`);
    return;
  }

  // The build role can read the GitHub App secret and write the task table; the coding agent must
  // run with the narrow agent role instead (Bedrock invoke + the dev deploy role only).
  if (!process.env.FACTORY_AGENT_ROLE_ARN) throw new Error("FACTORY_AGENT_ROLE_ARN is required in CodeBuild");
  const creds = await agentCredentials(values.task);

  const repo = repoFromEnv();
  const secret = await loadAppSecret();
  setGitAuth(await installationToken(secret));
  const dir = mkdtempSync(join(tmpdir(), "qmath-"));
  git(dir, "clone", "--no-tags", "--branch", repo.base, `https://github.com/${repo.owner}/${repo.repo}.git`, ".");
  git(dir, "config", "user.name", "qmath-factory[bot]");
  git(dir, "config", "user.email", "factory@qmath.invalid");

  // Installation tokens last 1 h and a build can run longer, so refresh before every push.
  const push = async (branch: string) => {
    setGitAuth(await installationToken(secret));
    git(dir, "push", "--force", "origin", `HEAD:refs/heads/${branch}`);
  };
  const gh = await octokit(secret);

  const outcome = await runAttempt(task, {
    repoDir: dir,
    // Prompts come from the factory checkout baked into the build, not from the cloned branch,
    // so an agent cannot rewrite its own instructions.
    factoryDir: process.env.FACTORY_HOME ?? join(process.cwd(), "factory"),
    base: repo.base,
    maxAgentCostUsd: Number(process.env.FACTORY_MAX_AGENT_COST_USD ?? "12"),
    agentCredentials: creds,
    log: (m) => console.log(m),
    pushBranch: async (spec) => push(branchFor(spec.id)),
    publish: async (spec, summary) => {
      await push(branchFor(spec.id));
      const pr = await openOrUpdatePr(gh, repo, spec, `${spec.id}: ${spec.title}`, prBody(spec, task.state, summary.review, summary.gates, summary.notes));
      return { prNumber: pr.number, prUrl: pr.url };
    },
  });

  const after = await recordOutcome(store, outcome);
  console.log(`[worker] ${outcome.taskId} -> ${outcome.kind}; task is now ${after.state.status}; cost $${outcome.usage.costUsd}`);
}

main().catch((e) => {
  console.error(e);
  // The loop's Finalize step records an agent_error if no outcome was written.
  process.exit(1);
});
