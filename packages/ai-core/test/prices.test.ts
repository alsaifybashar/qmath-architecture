import { describe, expect, it } from 'vitest';
import { costUsd } from '../src/index.js';

describe('costUsd', () => {
  it('prices input and output per million tokens', () => {
    expect(costUsd('eu.anthropic.claude-sonnet-5-5', { inputTokens: 1_000_000, outputTokens: 100_000 })).toBeCloseTo(3);
    expect(costUsd('eu.anthropic.claude-haiku-5-5', { inputTokens: 2000, outputTokens: 1000 })).toBeCloseTo(0.0007);
  });

  it('prices cache reads at 0.1x and writes at 1.25x input', () => {
    const p = { m: { inputPerMTok: 1, outputPerMTok: 0 } };
    expect(costUsd('m', { cacheReadInputTokens: 1_000_000, cacheWriteInputTokens: 1_000_000 }, p)).toBeCloseTo(1.35);
  });

  it('is zero for empty usage and fails closed on an unknown model', () => {
    expect(costUsd('eu.anthropic.claude-haiku-5-5', {})).toBe(0);
    expect(() => costUsd('eu.unknown.model', { inputTokens: 1 })).toThrow(/No price/);
  });
});
