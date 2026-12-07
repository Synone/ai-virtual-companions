import type { TokenUsage } from './llm/types.ts';

/**
 * USD per million tokens. Source: https://platform.claude.com/docs/en/about-claude/pricing
 * (checked 2026-12-07). Haiku 5.5 rates apply to prompts up to 100k tokens, which is
 * always the case here because the prompt builder keeps each turn far below that.
 */
export interface ModelPrice {
  input: number;
  output: number;
  cacheWrite: number; // 5-minute cache write
  cacheRead: number; // cache hits and refreshes
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
};

/** Cost of one call in USD. Unknown models (e.g. the fake provider) cost 0. */
export function computeCostUsd(model: string, usage: TokenUsage): number {
  const price = MODEL_PRICES[model];
  if (!price) return 0;
  const perToken = (perMillion: number) => perMillion / 1_000_000;
  return (
    usage.inputTokens * perToken(price.input) +
    usage.outputTokens * perToken(price.output) +
    usage.cacheWriteTokens * perToken(price.cacheWrite) +
    usage.cacheReadTokens * perToken(price.cacheRead)
  );
}
