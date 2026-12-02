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
 * Model IDs for the Mantle (Messages API) client used by the reviewer and triage. Mantle is a
 * regional endpoint (FACTORY_BEDROCK_REGION, default eu-north-1). Override with FACTORY_MODEL_<TIER>.
 */
export function modelId(tier: ModelTier, env: NodeJS.ProcessEnv = process.env): string {
  const override = env[`FACTORY_MODEL_${tier.toUpperCase()}`];
  if (override) return override;
  return `anthropic.claude-${tier}-5-5`;
}

/**
 * Model IDs for the coding agent (Claude Agent SDK -> bedrock-runtime). These are the EU
 * cross-region inference profiles, so inference stays inside the EU (ADR-0002). Verified to exist
 * in eu-north-1 on 2026-12-02 for opus/sonnet/haiku 5.5. Override with FACTORY_AGENT_MODEL_<TIER>.
 */
export function agentModelId(tier: ModelTier, env: NodeJS.ProcessEnv = process.env): string {
  const override = env[`FACTORY_AGENT_MODEL_${tier.toUpperCase()}`];
  if (override) return override;
  return `eu.anthropic.claude-${tier}-5-5`;
}

/** Escape hatch if an EU profile for opus is ever withdrawn: FACTORY_OPUS_UNAVAILABLE=1 runs those roles on sonnet. */
export function tierFor(role: Role, override?: ModelTier, env: NodeJS.ProcessEnv = process.env): ModelTier {
  const tier = override ?? ROLE_TIER[role];
  if (tier === "opus" && env.FACTORY_OPUS_UNAVAILABLE === "1") return "sonnet";
  return tier;
}

/**
 * USD per million tokens. These are Anthropic list prices used as an estimate; Bedrock prices
 * can differ, so the authoritative number is AWS Budgets on the factory account.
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
