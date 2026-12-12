export interface Price {
  inputPerMTok: number;
  outputPerMTok: number;
}

export interface TokenUsage {
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  cacheReadInputTokens?: number | undefined;
  cacheWriteInputTokens?: number | undefined;
}

// shortcut: USD per million tokens from Anthropic's first-party list (Haiku/Sonnet 5.5) and the Nova list; Bedrock
// eu. pricing is not in the ADRs. The live table is versioned in tutor.ai_limits (README §4.5); callers pass it in.
export const DEFAULT_PRICES: Readonly<Record<string, Price>> = {
  'eu.anthropic.claude-haiku-5-5': { inputPerMTok: 0.1, outputPerMTok: 0.5 },
  'eu.anthropic.claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10 },
  'eu.amazon.nova-micro-v1:0': { inputPerMTok: 0.035, outputPerMTok: 0.14 },
  'eu.amazon.nova-2-lite-v1:0': { inputPerMTok: 0.3, outputPerMTok: 2.5 },
};

const CACHE_READ = 0.1;
const CACHE_WRITE = 1.25;

/** Cost in USD. Use the output cap as outputTokens for the worst-case reservation. Unknown models throw (fail closed). */
export function costUsd(profileId: string, usage: TokenUsage, prices: Readonly<Record<string, Price>> = DEFAULT_PRICES): number {
  const p = prices[profileId];
  if (!p) throw new Error(`No price for ${profileId}`);
  const input =
    (usage.inputTokens ?? 0) +
    (usage.cacheReadInputTokens ?? 0) * CACHE_READ +
    (usage.cacheWriteInputTokens ?? 0) * CACHE_WRITE;
  return (input * p.inputPerMTok + (usage.outputTokens ?? 0) * p.outputPerMTok) / 1_000_000;
}
