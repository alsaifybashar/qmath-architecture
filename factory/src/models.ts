import type { ModelTier, Role, Usage } from "./types.js";

/** Default model per role (overridable per task with `model:`). */
export const ROLE_TIER: Record<Role, ModelTier> = {
  orchestrator: "opus",
  reviewer: "opus",
  "infra-cdk": "sonnet",
  "ts-backend": "sonnet",
  "python-backend": "sonnet",
  "ai-engineer": "sonnet",
  frontend: "sonnet",
  security: "sonnet",
  qa: "sonnet",
  "ops-docs": "haiku",
  triage: "haiku",
};

/**
 * Where the factory's models run (ADR-0041):
 *  - `anthropic` (default): the Claude API, authenticated with ANTHROPIC_API_KEY.
 *  - `bedrock`: Amazon Bedrock in FACTORY_BEDROCK_REGION (default eu-north-1), through EU inference profiles.
 * The product's tutor always uses Bedrock in the EU (ADR-0002, ADR-0014); this switch is only for the factory.
 */
export type Provider = "anthropic" | "bedrock";

export function provider(env: NodeJS.ProcessEnv = process.env): Provider {
  const p = env.FACTORY_PROVIDER ?? "anthropic";
  if (p !== "anthropic" && p !== "bedrock") throw new Error(`FACTORY_PROVIDER must be anthropic or bedrock, got ${p}`);
  return p;
}

/** Model ID for the Messages API client used by the reviewer and triage. Override with FACTORY_MODEL_<TIER>. */
export function modelId(tier: ModelTier, env: NodeJS.ProcessEnv = process.env): string {
  const override = env[`FACTORY_MODEL_${tier.toUpperCase()}`];
  if (override) return override;
  return provider(env) === "anthropic" ? `claude-${tier}-5-5` : `anthropic.claude-${tier}-5-5`;
}

/**
 * Model ID for the coding agent (Claude Agent SDK). On Bedrock these are the EU cross-region
 * inference profiles (verified in eu-north-1 on 2026-12-02). Override with FACTORY_AGENT_MODEL_<TIER>.
 */
export function agentModelId(tier: ModelTier, env: NodeJS.ProcessEnv = process.env): string {
  const override = env[`FACTORY_AGENT_MODEL_${tier.toUpperCase()}`];
  if (override) return override;
  return provider(env) === "anthropic" ? `claude-${tier}-5-5` : `eu.anthropic.claude-${tier}-5-5`;
}

/** Fails fast, before a task is started, when the chosen provider has no credentials. */
export function checkProviderCredentials(env: NodeJS.ProcessEnv = process.env): void {
  if (provider(env) === "anthropic" && !env.ANTHROPIC_API_KEY)
    throw new Error("ANTHROPIC_API_KEY is not set. Export it, or put it in factory/.env (gitignored). Set FACTORY_PROVIDER=bedrock to use Bedrock instead.");
}

/** Escape hatch if an EU profile for opus is ever withdrawn: FACTORY_OPUS_UNAVAILABLE=1 runs those roles on sonnet. */
export function tierFor(role: Role, override?: ModelTier, env: NodeJS.ProcessEnv = process.env): ModelTier {
  const tier = override ?? ROLE_TIER[role];
  if (tier === "opus" && env.FACTORY_OPUS_UNAVAILABLE === "1") return "sonnet";
  return tier;
}

/**
 * USD per million tokens: Claude API list prices, used to estimate spend for the harness's own cap.
 * Bedrock prices can differ. The authoritative numbers are the Claude Console spend limit (Claude
 * API) or AWS Budgets (Bedrock).
 */
export const PRICE: Record<ModelTier, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  opus: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  sonnet: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  haiku: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

export function costOf(tier: ModelTier, u: Omit<Usage, "costUsd">): number {
  const p = PRICE[tier];
  const usd =
    (u.inputTokens * p.input + u.outputTokens * p.output + (u.cacheReadTokens ?? 0) * p.cacheRead + (u.cacheWriteTokens ?? 0) * p.cacheWrite) /
    1_000_000;
  return Math.round(usd * 10_000) / 10_000;
}

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0),
    cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0),
    costUsd: Math.round((a.costUsd + b.costUsd) * 10_000) / 10_000,
  };
}

export const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
