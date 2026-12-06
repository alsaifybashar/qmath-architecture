import { query } from "@anthropic-ai/claude-agent-sdk";
import type { ModelTier, Role, Usage } from "../types.js";
import { agentModelId, costOf, provider } from "../models.js";

/**
 * Tools per role. No role gets WebFetch/WebSearch: fetched pages are an injection vector and
 * everything an agent needs is in the repo. Bash is needed to run pnpm, the Supabase CLI and pytest.
 */
const CODING = ["Read", "Write", "Edit", "MultiEdit", "Glob", "Grep", "Bash", "TodoWrite"];
export const ROLE_TOOLS: Record<Role, string[]> = {
  orchestrator: ["Read", "Glob", "Grep", "Write"],
  reviewer: ["Read", "Glob", "Grep"],
  triage: ["Read"],
  platform: CODING,
  "ts-backend": CODING,
  "python-backend": CODING,
  "ai-engineer": CODING,
  frontend: CODING,
  security: CODING,
  qa: CODING,
  "ops-docs": CODING,
};

export interface AgentRunInput {
  cwd: string;
  role: Role;
  tier: ModelTier;
  systemPromptAppend: string;
  prompt: string;
  maxTurns?: number;
  /** Aborts the run when exceeded (USD, estimated from token usage). */
  maxCostUsd?: number;
}

/** Variables that carry GitHub or container credentials; the agent must never inherit them. */
const STRIP = [/^AWS_CONTAINER_/, /^FACTORY_GITHUB/, /^GH_TOKEN$/, /^GITHUB_TOKEN$/, /^GIT_CONFIG_/];

/**
 * The agent's environment on the developer machine. The developer's own AWS_PROFILE / keys are
 * kept so Bedrock calls work when FACTORY_PROVIDER=bedrock; GitHub tokens are removed.
 */
export function agentEnv(base: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !STRIP.some((r) => r.test(k))) env[k] = v;
  if (provider(base) === "bedrock") {
    env.CLAUDE_CODE_USE_BEDROCK = "1";
    env.AWS_REGION = base.FACTORY_BEDROCK_REGION ?? base.AWS_REGION ?? "eu-north-1";
  } else {
    // Claude API: the SDK authenticates with ANTHROPIC_API_KEY, passed through from the harness.
    delete env.CLAUDE_CODE_USE_BEDROCK;
  }
  return env;
}

export interface AgentRunResult {
  ok: boolean;
  subtype: string;
  finalText: string;
  usage: Usage;
  turns: number;
  /** Set when the run ended in an error (SDK exception, auth failure, cost-cap abort). */
  error?: string;
}

/** Errors no retry of the agent can fix: credentials, model access, quotas. */
export const ENVIRONMENTAL = /Failed to authenticate|not available for this account|AccessDenied|UnrecognizedClient|ExpiredToken|ThrottlingException|ServiceQuotaExceeded|ECONNREFUSED|ENOTFOUND/i;

/**
 * Runs one Claude Agent SDK session on the configured provider (see models.ts `provider`): the Claude
 * API with ANTHROPIC_API_KEY, or Bedrock with CLAUDE_CODE_USE_BEDROCK and AWS credentials.
 */
export async function runAgent(input: AgentRunInput): Promise<AgentRunResult> {
  const model = agentModelId(input.tier);
  const abort = new AbortController();
  let usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
  let finalText = "";
  let subtype = "unknown";
  let turns = 0;

  const stream = query({
    prompt: input.prompt,
    options: {
      cwd: input.cwd,
      model,
      maxTurns: input.maxTurns ?? 120,
      allowedTools: ROLE_TOOLS[input.role],
      disallowedTools: ["WebFetch", "WebSearch"],
      permissionMode: "bypassPermissions",
      systemPrompt: { type: "preset", preset: "claude_code", append: input.systemPromptAppend },
      settingSources: ["project"],
      abortController: abort,
      env: agentEnv(process.env),
    },
  });

  let error: string | undefined;
  try {
    for await (const msg of stream) {
      if (msg.type === "assistant") {
        turns++;
        const u = (msg.message as { usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } }).usage;
        if (u && input.maxCostUsd) {
          const running = costOf(input.tier, {
            inputTokens: usage.inputTokens + (u.input_tokens ?? 0),
            outputTokens: usage.outputTokens + (u.output_tokens ?? 0),
          });
          if (running > input.maxCostUsd) abort.abort();
        }
      }
      if (msg.type === "result") {
        subtype = msg.subtype;
        if (msg.subtype === "success") finalText = msg.result;
        const u = msg.usage;
        const raw = {
          inputTokens: u.input_tokens ?? 0,
          outputTokens: u.output_tokens ?? 0,
          cacheReadTokens: u.cache_read_input_tokens ?? 0,
          cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
        };
        usage = { ...raw, costUsd: costOf(input.tier, raw) };
        turns = msg.num_turns ?? turns;
      }
    }
  } catch (e) {
    // The SDK throws on error results and on abort. Report it as a failed run instead of crashing
    // the worker, so the loop records an agent_error with a useful message.
    error = abort.signal.aborted ? `aborted: estimated cost exceeded USD ${input.maxCostUsd}` : e instanceof Error ? e.message : String(e);
    subtype = abort.signal.aborted ? "cost_cap" : "error";
  }

  return { ok: subtype === "success", subtype, finalText, usage, turns, error };
}
