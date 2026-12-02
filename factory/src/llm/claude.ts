import Anthropic from "@anthropic-ai/sdk";
import { AnthropicBedrockMantle } from "@anthropic-ai/bedrock-sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { ModelTier, Usage } from "../types.js";
import { costOf, modelId, provider } from "../models.js";

/** Messages API client for the reviewer and triage: the Claude API or Bedrock (Mantle), per FACTORY_PROVIDER. */
let client: Anthropic | AnthropicBedrockMantle | undefined;
const claude = () =>
  (client ??=
    provider() === "anthropic"
      ? new Anthropic()
      : new AnthropicBedrockMantle({ awsRegion: process.env.FACTORY_BEDROCK_REGION ?? process.env.AWS_REGION ?? "eu-north-1" }));

export class RefusalError extends Error {}

export interface StructuredCall<T extends z.ZodTypeAny> {
  tier: ModelTier;
  system: string;
  user: string;
  schema: T;
  effort?: "low" | "medium" | "high" | "xhigh";
  maxTokens?: number;
}

/**
 * One structured-output call. On a `refusal` stop reason it retries once on the next tier down
 * (opus -> sonnet). This client-side retry works on both providers; server-side `fallbacks` exist
 * only on the Claude API, so they are not used here.
 */
export async function structured<T extends z.ZodTypeAny>(call: StructuredCall<T>): Promise<{ value: z.infer<T>; usage: Usage }> {
  const tiers: ModelTier[] = call.tier === "opus" ? ["opus", "sonnet"] : [call.tier];
  let total: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  for (const tier of tiers) {
    const res = await claude().messages.parse({
      model: modelId(tier),
      max_tokens: call.maxTokens ?? 16_000,
      system: call.system,
      messages: [{ role: "user", content: call.user }],
      output_config: { effort: call.effort ?? "medium", format: zodOutputFormat(call.schema) },
    });
    const raw = { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, cacheReadTokens: res.usage.cache_read_input_tokens ?? 0 };
    total = { inputTokens: total.inputTokens + raw.inputTokens, outputTokens: total.outputTokens + raw.outputTokens, costUsd: total.costUsd + costOf(tier, raw) };
    if (res.stop_reason === "refusal") continue;
    if (res.parsed_output == null) throw new Error(`model returned no parseable output (stop_reason=${res.stop_reason})`);
    return { value: res.parsed_output as z.infer<T>, usage: total };
  }
  throw new RefusalError("The model declined this request on every tier tried.");
}

/** Plain-text call (triage summaries). */
export async function text(tier: ModelTier, system: string, user: string, maxTokens = 2_000): Promise<{ value: string; usage: Usage }> {
  const res = await claude().messages.create({
    model: modelId(tier),
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: user }],
    output_config: { effort: "low" },
  });
  const value = res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  const raw = { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens };
  return { value, usage: { ...raw, costUsd: costOf(tier, raw) } };
}
