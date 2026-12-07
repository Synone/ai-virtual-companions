/**
 * English Evaluation module (Phase 5).
 * Runs beside the conversation, never inside the character's reply: it reads the
 * user's verbatim message and returns structured corrections for the side panel.
 */

export type CorrectionKind = 'error' | 'unnatural';

export interface Correction {
  original: string;
  improved: string;
  kind: CorrectionKind;
  explanation: string;
  usefulExpressions: string[];
  severity: 1 | 2 | 3;
}

export interface EnglishEvaluator {
  evaluate(userMessage: string, context: { previousTurns: string[] }): Promise<Correction[]>;
}

export class NotYetAvailableEvaluator implements EnglishEvaluator {
  async evaluate(): Promise<Correction[]> {
    return [];
  }
}
