import type { UsageRecord } from '@avc/contracts';
import { computeCostUsd, type LLMProvider, type TokenUsage } from '@avc/providers';
import type { Repositories } from '../../repositories/types.ts';

/** Stores the cost of a background call so it counts towards the monthly cap. */
export function recordUsage(
  repos: Repositories,
  llm: LLMProvider,
  model: string,
  usage: TokenUsage,
  purpose: UsageRecord['purpose'],
  messageId: string | null = null,
): UsageRecord {
  return repos.usage.record({
    messageId,
    provider: llm.name,
    model,
    purpose,
    ...usage,
    costUsd: llm.name === 'fake' ? 0 : computeCostUsd(model, usage),
  });
}

/** True when this month's spending cap is reached (background work then pauses). */
export function overSpendingCap(repos: Repositories, llm: LLMProvider, now = new Date()): boolean {
  if (llm.name === 'fake') return false;
  const cap = repos.settings.getSettings().monthlyCapUsd;
  return cap > 0 && repos.usage.monthTotals(now.toISOString().slice(0, 7)).costUsd >= cap;
}
